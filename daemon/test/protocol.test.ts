import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	crc16,
	crcHex,
	encodeFrame,
	parseLine,
	validateBuzz,
	validateControllerFrame,
	validateHostCommand,
	validateLed
} from '../src/protocol.js';

test('CRC-16/CCITT-FALSE check value', () => {
	assert.equal(crc16('123456789'), 0x29b1);
	assert.equal(crcHex('123456789'), '29B1');
	assert.equal(crcHex(''), 'FFFF');
});

test('frame round-trip', () => {
	const msg = { t: 'vend', id: 3, slot: 12, price: 50 };
	const line = encodeFrame(msg);
	assert.match(line, /^~\{"t":"vend","id":3,"slot":12,"price":50\}\*[0-9A-F]{4}$/);
	assert.deepEqual(parseLine(line), { kind: 'frame', msg });
	assert.deepEqual(parseLine(line + '\r'), { kind: 'frame', msg }, 'CR before LF is ignored');
	const lower = line.slice(0, -4) + line.slice(-4).toLowerCase();
	assert.deepEqual(parseLine(lower), { kind: 'frame', msg }, 'lowercase CRC accepted');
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

test('controller frame validation (v2 events)', () => {
	assert.ok(validateControllerFrame({ t: 'credit', seq: 3, credit: 20, source: 'bill' }));
	assert.equal(validateControllerFrame({ t: 'credit', seq: 3, credit: 20 }), null, 'source required');
	assert.equal(validateControllerFrame({ t: 'credit', seq: 3, credit: '20', source: 'bill' }), null);
	assert.equal(validateControllerFrame({ t: 'credit', credit: 20, source: 'bill' }), null, 'seq required');
	assert.equal(validateControllerFrame({ t: 'mystery', seq: 1 }), null);
	assert.equal(validateControllerFrame({ t: 'catalog_changed', seq: 1, slot: 1 }), null, 'v1 event gone');
	assert.ok(validateControllerFrame({ t: 'ack', seq: 1, id: 2, ok: false, err: 'door_open' }));
	assert.ok(validateControllerFrame({ t: 'ack', seq: 1, id: 2, ok: true, accepting: false }));
	assert.equal(validateControllerFrame({ t: 'ack', seq: 1, id: 2, ok: true, accepting: 'no' }), null);
	assert.ok(validateControllerFrame({ t: 'ack', seq: 1, id: 2, ok: true, cleared: 150 }));
	assert.ok(validateControllerFrame({ t: 'boot', seq: 1, fw: 'x', reason: 'poweron', credit: 0 }));
	assert.equal(validateControllerFrame({ t: 'boot', seq: 1, fw: 'x', reason: 'poweron' }), null);
	assert.ok(validateControllerFrame({ t: 'bill', seq: 1, amount: 50 }));
	assert.ok(validateControllerFrame({ t: 'accepting', seq: 1, accepting: true }));
	assert.ok(validateControllerFrame({ t: 'door', seq: 1, open: true }));
	assert.ok(validateControllerFrame({ t: 'vend_ok', seq: 1, slot: 1, price: 50, credit: 0 }));
	assert.ok(validateControllerFrame({ t: 'vend_start_failed', seq: 1, slot: 1, reason: 'driver' }));
	assert.ok(validateControllerFrame({ t: 'test_done', seq: 1, slot: 1, ok: true, motor: 'ok' }));
	assert.equal(validateControllerFrame({ t: 'test_done', seq: 1, slot: 1, motor: 'ok' }), null);
	const status = {
		credit: 0,
		state: 'idle',
		slot: 0,
		accepting: false,
		door_open: false,
		uptime: 3,
		wifi: { connected: true, ip: '192.168.1.40' },
		last_vend: { slot: 12, price: 50, result: 'ok', seq: 42 }
	};
	assert.ok(validateControllerFrame({ t: 'ack', seq: 1, id: 1, ok: true, status }));
	assert.ok(validateControllerFrame({ t: 'ack', seq: 1, id: 1, ok: true, status: { ...status, last_vend: null } }));
	assert.equal(
		validateControllerFrame({ t: 'ack', seq: 1, id: 1, ok: true, status: { ...status, door_open: undefined } }),
		null
	);
	const machine = { proto: 2, fw: 'x', board: 'v5.1', name: 'm', rows: 6, cols: 10, slots: 60, acceptor: 'pulse', door_sensor: true };
	assert.ok(validateControllerFrame({ t: 'ack', seq: 1, id: 1, ok: true, machine }));
});

test('host command validation', () => {
	assert.deepEqual(validateHostCommand({ t: 'vend', id: 4, slot: 'x', price: 50 }), { ok: false, id: 4 });
	assert.deepEqual(validateHostCommand({ t: 'vend', id: 4, slot: 3 }), { ok: false, id: 4 }, 'price required');
	assert.deepEqual(validateHostCommand({ t: 'vend', id: 4, slot: 99, price: -1 }), {
		ok: true,
		cmd: { t: 'vend', id: 4, slot: 99, price: -1 }
	}, 'ranges are left to the vend checks');
	assert.deepEqual(validateHostCommand({ t: 'ping' }), { ok: false, id: null });
	assert.deepEqual(validateHostCommand({ t: 'hello', id: 1, proto: 2 }), { ok: true, cmd: { t: 'hello', id: 1, proto: 2 } });
	assert.deepEqual(validateHostCommand({ t: 'get_catalog', id: 1 }), { ok: false, id: 1 }, 'v1 command gone');
	assert.equal(validateHostCommand({ t: 'test_motor', id: 1, slot: 4 }).ok, true);
	assert.equal(validateHostCommand({ t: 'accept', id: 1, on: 1 }).ok, false);
	assert.equal(validateHostCommand({ t: 'accept', id: 1, on: true }).ok, true);
	assert.equal(validateHostCommand({ t: 'clear_credit', id: 1, reason: 'refund by ana' }).ok, true);
	assert.equal(validateHostCommand({ t: 'clear_credit', id: 1, reason: 'x'.repeat(41) }).ok, false);
	assert.equal(validateHostCommand({ t: 'clear_credit', id: 1, reason: '₱'.repeat(14) }).ok, false, '42 bytes in UTF-8');
	assert.equal(validateHostCommand({ t: 'clear_credit', id: 1 }).ok, false);
});

test('led validation', () => {
	assert.deepEqual(validateLed({ target: 'rgb', mode: 'blink', color: '#00C853', period_ms: 800 }), {
		target: 'rgb',
		mode: 'blink',
		color: '#00C853',
		period_ms: 800
	});
	assert.deepEqual(validateLed({ target: 'status', mode: 'on' }), { target: 'status', mode: 'on' });
	assert.deepEqual(validateLed({ target: 'status', mode: 'on', color: 'junk' }), { target: 'status', mode: 'on' }, 'color ignored on status');
	assert.equal(validateLed({ target: 'rgb', mode: 'on', color: '00C853' }), null);
	assert.equal(validateLed({ target: 'rgb', mode: 'on', color: '#00C85' }), null);
	assert.equal(validateLed({ target: 'rgb', mode: 'strobe' }), null);
	assert.equal(validateLed({ target: 'back', mode: 'on' }), null);
	assert.equal(validateLed({ target: 'rgb', mode: 'blink', period_ms: 199 }), null);
	assert.equal(validateLed({ target: 'rgb', mode: 'blink', period_ms: 5001 }), null);
	assert.equal(validateLed({ target: 'rgb', mode: 'blink', period_ms: 1000.5 }), null);
	assert.ok(validateLed({ target: 'rgb', mode: 'pulse', period_ms: 200 }));
	assert.ok(validateLed({ target: 'rgb', mode: 'pulse', period_ms: 5000 }));
});

test('buzz validation', () => {
	assert.deepEqual(validateBuzz({ pattern: 'bill' }), { pattern: 'bill' });
	assert.equal(validateBuzz({ pattern: 'siren' }), null);
	assert.deepEqual(validateBuzz({ tones: [[2000, 80], [0, 60], [2600, 120]] }), { tones: [[2000, 80], [0, 60], [2600, 120]] });
	assert.equal(validateBuzz({}), null, 'one of pattern/tones required');
	assert.equal(validateBuzz({ pattern: 'ok', tones: [[2000, 80]] }), null, 'not both');
	assert.equal(validateBuzz({ tones: [] }), null);
	assert.equal(validateBuzz({ tones: Array(17).fill([1000, 10]) }), null, 'at most 16 tones');
	assert.ok(validateBuzz({ tones: Array(16).fill([1000, 10]) }));
	assert.equal(validateBuzz({ tones: [[199, 100]] }), null);
	assert.equal(validateBuzz({ tones: [[8001, 100]] }), null);
	assert.ok(validateBuzz({ tones: [[200, 10], [8000, 2000]] }));
	assert.equal(validateBuzz({ tones: [[1000, 9]] }), null);
	assert.equal(validateBuzz({ tones: [[1000, 2001]] }), null);
	assert.equal(validateBuzz({ tones: [[1000, 2000], [1000, 2000], [1000, 1001]] }), null, 'total > 5000 ms');
	assert.ok(validateBuzz({ tones: [[1000, 2000], [1000, 2000], [1000, 1000]] }), 'total = 5000 ms');
	assert.equal(validateBuzz({ tones: [[1000]] }), null);
	assert.equal(validateBuzz({ tones: [['1000', 10]] }), null);
});
