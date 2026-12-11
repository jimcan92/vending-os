import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc16, crcHex, encodeFrame, parseLine, validateControllerFrame, validateHostCommand } from '../src/protocol.js';

test('CRC-16/CCITT-FALSE check value', () => {
	assert.equal(crc16('123456789'), 0x29b1);
	assert.equal(crcHex('123456789'), '29B1');
	assert.equal(crcHex(''), 'FFFF');
});

test('frame round-trip', () => {
	const msg = { t: 'vend', id: 3, slot: 12 };
	const line = encodeFrame(msg);
	assert.match(line, /^~\{"t":"vend","id":3,"slot":12\}\*[0-9A-F]{4}$/);
	assert.deepEqual(parseLine(line), { kind: 'frame', msg });
	assert.deepEqual(parseLine(line + '\r'), { kind: 'frame', msg }, 'CR before LF is ignored');
	const utf = { t: 'ack', seq: 1, id: 1, ok: true, name: 'Kape ₱' };
	assert.deepEqual(parseLine(encodeFrame(utf)), { kind: 'frame', msg: utf });
});

test('encodeFrame enforces the 1024-byte JSON limit', () => {
	assert.throws(() => encodeFrame({ t: 'x', pad: 'a'.repeat(1100) }), /too long/);
});

test('bad CRC, garbage and log lines', () => {
	const good = encodeFrame({ t: 'ping', id: 1 });
	const flipped = good.slice(0, -1) + (good.endsWith('0') ? '1' : '0');
	assert.deepEqual(parseLine(flipped), { kind: 'bad', reason: 'crc mismatch' });
	assert.equal(parseLine('~{"t":"ping"').kind, 'bad');
	assert.deepEqual(parseLine('~{"t":"ping"}*ZZZZ'), { kind: 'bad', reason: 'malformed crc' });
	const notJson = '{t:ping}';
	assert.deepEqual(parseLine(`~${notJson}*${crcHex(notJson)}`), { kind: 'bad', reason: 'bad json' });
	const noT = '{"seq":1}';
	assert.deepEqual(parseLine(`~${noT}*${crcHex(noT)}`), { kind: 'bad', reason: 'no t' });
	const arr = '[1,2]';
	assert.deepEqual(parseLine(`~${arr}*${crcHex(arr)}`), { kind: 'bad', reason: 'not an object' });
	assert.deepEqual(parseLine('[PULSE] bill P20\r'), { kind: 'log', text: '[PULSE] bill P20' });
	assert.deepEqual(parseLine('x ~{"t":"a"}*0000'), { kind: 'log', text: 'x ~{"t":"a"}*0000' });
	assert.deepEqual(parseLine(''), { kind: 'log', text: '' });
});

test('frame field validation', () => {
	assert.ok(validateControllerFrame({ t: 'credit', seq: 3, credit: 20 }));
	assert.equal(validateControllerFrame({ t: 'credit', seq: 3, credit: '20' }), null);
	assert.equal(validateControllerFrame({ t: 'credit', credit: 20 }), null, 'seq required');
	assert.equal(validateControllerFrame({ t: 'mystery', seq: 1 }), null);
	assert.ok(validateControllerFrame({ t: 'ack', seq: 1, id: 2, ok: false, err: 'busy' }));
	assert.deepEqual(validateHostCommand({ t: 'vend', id: 4, slot: 'x' }), { ok: false, id: 4 });
	assert.deepEqual(validateHostCommand({ t: 'ping' }), { ok: false, id: null });
	assert.deepEqual(validateHostCommand({ t: 'hello', id: 1, proto: 1 }), { ok: true, cmd: { t: 'hello', id: 1, proto: 1 } });
});
