import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rawLink, setup, sleep, waitFor } from './helpers.js';
import { encodeFrame } from '../src/protocol.js';
import type { ControllerEvent } from '../src/protocol.js';
import type { VendOutcome } from '../src/controller.js';

const brief = (e: ControllerEvent) =>
	e.t === 'credit' ? `credit:${e.source}` : e.t === 'accepting' ? `accepting:${e.accepting}` : e.t;

test('hello → accept → bill → vend ok: v2 event order and credit', async () => {
	const { sim, ctl, logs, stop } = await setup();
	try {
		assert.equal(ctl.state.machine?.proto, 2);
		assert.equal(ctl.state.machine?.slots, 60);
		assert.equal(ctl.state.machine?.door_sensor, true);
		assert.ok(!('catalog' in ctl.state), 'no catalog in v2');
		assert.ok(logs.some((l) => l.startsWith('[BOOT]')), 'boot log lines are surfaced');
		assert.ok(logs.includes('[PULSE] acceptor ready ~ mode jumper=pulse'), "a '~' inside a log line stays a log line");
		assert.equal(ctl.state.badFrames, 0);
		assert.equal(ctl.state.status?.accepting, false, 'acceptance starts off after hello');
		assert.equal(sim.insertBill(50), false);

		const events: ControllerEvent[] = [];
		const done: VendOutcome[] = [];
		ctl.on('event', (e) => events.push(e));
		ctl.on('vend_done', (v) => done.push(v));

		assert.deepEqual(await ctl.accept(true), { ok: true, accepting: true });
		await waitFor(() => events.some((e) => e.t === 'accepting'), 1000);
		assert.equal(sim.insertBill(50), true);
		assert.equal(sim.insertBill(20), true);
		await waitFor(() => ctl.state.status?.credit === 70, 1000, 'credit 70');

		assert.deepEqual(await ctl.vend(12, 50), { ok: true, slot: 12, price: 50 });
		await waitFor(() => events.some((e) => e.t === 'idle') && ctl.state.status?.accepting === true, 1000, 'idle');
		await waitFor(() => events.filter((e) => e.t === 'accepting').length === 3, 1000);
		assert.deepEqual(events.map(brief), [
			'accepting:true',
			'bill',
			'credit:bill',
			'bill',
			'credit:bill',
			'accepting:false',
			'vend_started',
			'credit:vend',
			'vend_ok',
			'idle',
			'accepting:true'
		]);
		const ok = events.find((e) => e.t === 'vend_ok');
		assert.ok(ok && ok.t === 'vend_ok');
		assert.deepEqual([ok.slot, ok.price, ok.credit], [12, 50, 20]);
		assert.equal(sim.credit, 20);
		assert.equal(sim.nvs.credit, 20, 'deduction saved to NVS');
		assert.deepEqual(done, [{ slot: 12, price: 50, result: 'ok', reason: null, credit: 20, recovered: false }]);
		await waitFor(() => ctl.state.status?.last_vend?.result === 'ok', 1000, 'last_vend refreshed');
		assert.equal(ctl.state.status?.last_vend?.slot, 12);
	} finally {
		await stop();
	}
});

test('vend checks in spec order: slot, price, busy, door, credit', async () => {
	const { sim, ctl, stop } = await setup({ vendMs: 300 }, { accept: true });
	try {
		const refused: [number, number, string][] = [];
		ctl.on('vend_refused', (s, p, e) => refused.push([s, p, e]));
		assert.deepEqual(await ctl.vend(61, 50), { ok: false, err: 'invalid_slot' });
		assert.deepEqual(await ctl.vend(0, 50), { ok: false, err: 'invalid_slot' });
		assert.deepEqual(await ctl.vend(61, 0), { ok: false, err: 'invalid_slot' }, 'slot before price');
		assert.deepEqual(await ctl.vend(1, 0), { ok: false, err: 'invalid_price' });
		assert.deepEqual(await ctl.vend(1, 10001), { ok: false, err: 'invalid_price' });
		assert.deepEqual(await ctl.vend(1, 50), { ok: false, err: 'no_credit' });
		sim.setDoor(true);
		assert.deepEqual(await ctl.vend(1, 50), { ok: false, err: 'door_open' }, 'door before credit');
		sim.setDoor(false);
		await waitFor(() => sim.accepting);
		sim.insertBill(100);
		await waitFor(() => ctl.state.status?.credit === 100);
		sim.setDoor(true);
		assert.deepEqual(await ctl.vend(1, 50), { ok: false, err: 'door_open' });
		sim.setDoor(false);
		assert.equal((await ctl.vend(1, 50)).ok, true);
		sim.setDoor(true);
		assert.deepEqual(await ctl.vend(2, 50), { ok: false, err: 'busy' }, 'busy before door');
		assert.deepEqual(await ctl.vend(2, 0), { ok: false, err: 'invalid_price' }, 'price before busy');
		assert.equal(sim.insertBill(20), false, 'acceptor inhibited while the motor runs');
		assert.equal(sim.credit, 100, 'credit reserved, not deducted, while the motor runs');
		assert.equal(refused.length, 10);
		assert.deepEqual(refused[5], [1, 50, 'no_credit']);
		await waitFor(() => sim.state === 'idle', 1000);
		assert.equal(sim.credit, 50);
	} finally {
		await stop();
	}
});

test('acceptance rules: attach, wish, motor, door', async () => {
	const { sim, ctl, stop } = await setup({ vendMs: 100 });
	try {
		assert.equal(sim.accepting, false, 'off after hello');
		assert.deepEqual(await ctl.accept(true), { ok: true, accepting: true });
		sim.setDoor(true);
		await waitFor(() => ctl.state.status?.accepting === false && ctl.state.status?.door_open === true, 1000);
		assert.equal(sim.insertBill(20), false, 'door open inhibits');
		assert.deepEqual(await ctl.accept(true), { ok: true, accepting: false }, 'ack reports the real state');
		sim.setDoor(false);
		await waitFor(() => ctl.state.status?.accepting === true, 1000, 'wish remembered across the door');
		sim.insertBill(50);
		await waitFor(() => ctl.state.status?.credit === 50);
		await ctl.vend(1, 50);
		assert.equal(sim.accepting, false, 'off while the motor runs');
		await waitFor(() => sim.state === 'idle' && ctl.state.status?.accepting === true, 1000, 'back on by itself');
		assert.deepEqual(await ctl.accept(false), { ok: true, accepting: false });
		await waitFor(() => ctl.state.status?.accepting === false);
	} finally {
		await stop();
	}
});

test('vend fault keeps credit; vend_done carries the price', async () => {
	const { sim, ctl, stop } = await setup({ failSlot: 23 }, { accept: true });
	try {
		const events: ControllerEvent[] = [];
		const done: VendOutcome[] = [];
		ctl.on('event', (e) => events.push(e));
		ctl.on('vend_done', (v) => done.push(v));
		sim.insertBill(100);
		await waitFor(() => ctl.state.status?.credit === 100);
		assert.equal((await ctl.vend(23, 50)).ok, true);
		await waitFor(() => events.some((e) => e.t === 'idle'), 1000, 'idle after fault');
		const failed = events.find((e) => e.t === 'vend_failed');
		assert.ok(failed && failed.t === 'vend_failed');
		assert.equal(failed.credit, 100);
		assert.equal(failed.motor, 'no-feedback');
		const idle = events.find((e) => e.t === 'idle');
		assert.ok(idle && idle.t === 'idle' && idle.after_fault === true);
		assert.ok(!events.some((e) => e.t === 'credit' && e.source === 'vend'), 'no deduction');
		assert.equal(ctl.state.status?.credit, 100);
		assert.equal(sim.nvs.credit, 100);
		assert.equal(done.length, 1);
		assert.equal(done[0]!.result, 'failed');
		assert.equal(done[0]!.price, 50);
		assert.match(ctl.state.lastError ?? '', /vend failed on slot 23/);
		await waitFor(() => ctl.state.status?.last_vend?.result === 'failed', 1000);
	} finally {
		await stop();
	}
});

test('start_failed: refused in the ack, or vend_start_failed after the ack', async () => {
	const { sim, ctl, stop } = await setup({ startFailSlot: 2, lateStartFailSlot: 3 }, { accept: true });
	try {
		const events: ControllerEvent[] = [];
		ctl.on('event', (e) => events.push(e));
		sim.insertBill(50);
		await waitFor(() => ctl.state.status?.credit === 50);
		assert.deepEqual(await ctl.vend(2, 50), { ok: false, err: 'start_failed' });
		assert.deepEqual(await ctl.vend(3, 50), { ok: true, slot: 3, price: 50 });
		await waitFor(() => events.some((e) => e.t === 'idle'), 1000);
		const types = events.map(brief).slice(events.findIndex((e) => e.t === 'accepting' && !e.accepting));
		assert.deepEqual(types.slice(0, 3), ['accepting:false', 'vend_start_failed', 'idle']);
		assert.ok(!events.some((e) => e.t === 'vend_started'));
		assert.equal(sim.credit, 50, 'credit kept');
		await waitFor(() => ctl.state.status?.last_vend?.result === 'start_failed' && ctl.state.status.accepting, 1000);
	} finally {
		await stop();
	}
});

test('test_motor: no credit, allowed with the door open, faults reported', async () => {
	const { sim, ctl, stop } = await setup({ failSlot: 23, vendMs: 60 });
	try {
		const events: ControllerEvent[] = [];
		ctl.on('event', (e) => events.push(e));
		const done: VendOutcome[] = [];
		ctl.on('vend_done', (v) => done.push(v));
		sim.setDoor(true);
		await waitFor(() => ctl.state.status?.door_open === true);
		assert.deepEqual(await ctl.testMotor(5), { ok: true, slot: 5 });
		assert.equal(sim.state, 'testing');
		assert.deepEqual(await ctl.testMotor(6), { ok: false, err: 'busy' });
		assert.deepEqual(await ctl.vend(6, 50), { ok: false, err: 'busy' });
		assert.deepEqual(await ctl.clearCredit('x'), { ok: false, err: 'busy' });
		await waitFor(() => events.some((e) => e.t === 'idle'), 1000);
		const td = events.find((e) => e.t === 'test_done');
		assert.ok(td && td.t === 'test_done');
		assert.deepEqual([td.slot, td.ok, td.motor], [5, true, 'ok']);
		assert.equal(sim.credit, 0);

		events.length = 0;
		assert.equal((await ctl.testMotor(23)).ok, true);
		await waitFor(() => events.some((e) => e.t === 'idle'), 1000);
		const bad = events.find((e) => e.t === 'test_done');
		assert.ok(bad && bad.t === 'test_done' && bad.ok === false && bad.motor === 'no-feedback');
		const idle = events.find((e) => e.t === 'idle');
		assert.ok(idle && idle.t === 'idle' && idle.after_fault === true);
		assert.deepEqual(await ctl.testMotor(61), { ok: false, err: 'invalid_slot' });
		assert.equal(done.length, 0, 'tests are not sales');
		await waitFor(() => ctl.state.status?.last_vend?.result === 'test_failed', 1000);
		assert.equal(ctl.state.status?.last_vend?.price, 0);
	} finally {
		await stop();
	}
});

test('clear_credit: returns the amount, credit event source clear, NVS cleared', async () => {
	const { sim, ctl, stop } = await setup({ vendMs: 200 }, { accept: true });
	try {
		const events: ControllerEvent[] = [];
		ctl.on('event', (e) => events.push(e));
		sim.insertBill(100);
		sim.insertBill(50);
		await waitFor(() => ctl.state.status?.credit === 150);
		await ctl.vend(1, 50);
		assert.deepEqual(await ctl.clearCredit('refund by ana'), { ok: false, err: 'busy' }, 'busy while a motor runs');
		await waitFor(() => sim.state === 'idle', 1000);
		assert.deepEqual(await ctl.clearCredit('refund by ana'), { ok: true, cleared: 100 });
		await waitFor(() => events.some((e) => e.t === 'credit' && e.source === 'clear'), 1000);
		assert.equal(ctl.state.status?.credit, 0);
		assert.equal(sim.nvs.credit, 0);
		const n = events.length;
		assert.deepEqual(await ctl.clearCredit('again'), { ok: true, cleared: 0 });
		await sleep(30);
		assert.ok(!events.slice(n).some((e) => e.t === 'credit'), 'no credit event when nothing changed');
	} finally {
		await stop();
	}
});

test('LEDs and buzzer: offline light, led replaces it, buzz plays and ends', async () => {
	const { sim, ctl, stop } = await setup();
	try {
		assert.equal(sim.offline, true, 'offline light stays until the host sets an LED');
		assert.deepEqual(sim.simState.leds.rgb, { mode: 'pulse', color: '#FF0000', period_ms: 3000 });
		assert.equal(sim.simState.leds.status.mode, 'off');

		assert.deepEqual(await ctl.led({ target: 'rgb', mode: 'blink', color: '#00c853', period_ms: 800 }), { ok: true });
		assert.equal(sim.offline, false);
		assert.deepEqual(sim.simState.leds.rgb, { mode: 'blink', color: '#00C853', period_ms: 800 });
		assert.deepEqual(await ctl.led({ target: 'status', mode: 'pulse' }), { ok: true });
		assert.equal(sim.simState.leds.status.mode, 'blink', 'status LED treats pulse as blink');
		assert.deepEqual(await ctl.led({ target: 'rgb', mode: 'on' }), { ok: true });
		assert.equal(sim.simState.leds.rgb.color, '#FFFFFF', 'default white');

		const changes: unknown[] = [];
		sim.on('change', (s) => changes.push(s.buzz));
		assert.deepEqual(await ctl.buzz({ pattern: 'bill' }), { ok: true });
		assert.equal(sim.simState.buzz?.pattern, 'bill');
		assert.deepEqual(await ctl.buzz({ tones: [[2000, 40]] }), { ok: true });
		assert.equal(sim.simState.buzz?.pattern, null, 'a new buzz replaces the one playing');
		assert.deepEqual(sim.simState.buzz?.tones, [[2000, 40]]);
		await waitFor(() => sim.buzz === null, 500, 'buzz ends');
		assert.ok(changes.includes(null));
	} finally {
		await stop();
	}
});

test('credit survives a simulated reboot (NVS); the controller resyncs and re-applies accept and LEDs', async () => {
	const { sim, ctl, stop } = await setup({}, { accept: true });
	try {
		await ctl.led({ target: 'rgb', mode: 'on', color: '#00FF00' });
		sim.insertBill(100);
		await waitFor(() => ctl.state.status?.credit === 100);
		const events: ControllerEvent[] = [];
		ctl.on('event', (e) => events.push(e));
		const sent: string[] = [];
		ctl.on('frame', (dir, msg) => dir === 'tx' && sent.push(String(msg.t)));
		sim.reboot();
		assert.equal(sim.credit, 100, 'restored from NVS at boot');
		assert.equal(sim.offline, true);
		await waitFor(() => events.some((e) => e.t === 'boot'), 1000);
		const boot = events.find((e) => e.t === 'boot');
		assert.ok(boot && boot.t === 'boot' && boot.credit === 100 && boot.reason === 'software');
		await waitFor(() => sent.includes('hello'), 1000, 're-hello');
		await waitFor(() => ctl.state.connected && sim.accepting && !sim.offline, 1000, 'wishes re-applied');
		assert.ok(sent.includes('get_status') && sent.includes('accept') && sent.includes('led'));
		assert.equal(ctl.state.status?.credit, 100);
		assert.equal(sim.simState.leds.rgb.color, '#00FF00');
		await waitFor(() => ctl.state.status?.accepting === true, 1000);
		assert.equal(ctl.state.status?.last_vend, null, 'last_vend resets at boot');
	} finally {
		await stop();
	}
});

test('lost frames: seq gap → get_status, and a lost vend_ok is recovered from last_vend', async () => {
	const { sim, ctl, stop } = await setup({}, { accept: true });
	try {
		const sent: string[] = [];
		ctl.on('frame', (dir, msg) => dir === 'tx' && sent.push(String(msg.t)));
		const done: VendOutcome[] = [];
		ctl.on('vend_done', (v) => done.push(v));
		sim.insertBill(100);
		await waitFor(() => ctl.state.status?.credit === 100);
		sim.loseFrames(3);
		sim.insertBill(20); // arrives with a gap
		await waitFor(() => sent.includes('get_status') && ctl.state.status?.credit === 120, 1000, 'resync');
		assert.equal(ctl.state.connected, true);

		// Lose the credit and vend_ok frames; the idle frame shows the gap.
		await ctl.vend(7, 100);
		sim.dropFrames(['credit', 'vend_ok']);
		await waitFor(() => done.length === 1, 1500, 'recovered vend');
		assert.deepEqual(done[0], { slot: 7, price: 100, result: 'ok', reason: null, credit: 20, recovered: true });
		assert.equal(ctl.state.status?.credit, 20);
	} finally {
		await stop();
	}
});

test('detached during a vend: the vend finishes, the result is in status.last_vend (raw link)', async () => {
	const { sim, cmd, frames, stop } = rawLink({ vendMs: 250, livenessMs: 100 });
	try {
		assert.equal((await cmd({ t: 'hello', proto: 2 })).ok, true);
		assert.equal((await cmd({ t: 'accept', on: true })).accepting, true);
		sim.insertBill(100);
		const ack = await cmd({ t: 'vend', slot: 4, price: 50 });
		assert.deepEqual([ack.ok, ack.slot, ack.price], [true, 4, 50]);
		await waitFor(() => !sim.attached, 1000, 'detach');
		assert.equal(sim.offline, true, 'offline light after detach');
		assert.equal(sim.accepting, false);
		await waitFor(() => sim.state === 'idle', 1000, 'vend finished while detached');
		assert.ok(!frames().some((f) => f.t === 'vend_ok'), 'no events while detached');
		assert.equal(sim.credit, 50);
		const hello = await cmd({ t: 'hello', proto: 2 });
		assert.equal(hello.ok, true);
		const st = (await cmd({ t: 'get_status' })).status as Record<string, any>;
		assert.equal(st.credit, 50);
		assert.equal(st.accepting, false, 'acceptance off after hello');
		assert.deepEqual({ ...st.last_vend, seq: 0 }, { slot: 4, price: 50, result: 'ok', seq: 0 });
		assert.ok(st.last_vend.seq >= (ack.seq as number));
	} finally {
		await stop();
	}
});

test('controller re-attaches after the simulator detached it', async () => {
	const { sim, ctl, stop } = await setup({ livenessMs: 100 }, { pingMs: 1000 });
	try {
		// ping every 1 s > 100 ms liveness: the sim detaches, the next ping gets
		// not_attached, and the controller says hello again.
		await waitFor(() => !sim.attached, 1000, 'sim detach');
		await waitFor(() => sim.attached && ctl.state.connected, 2000, 're-attach');
	} finally {
		await stop();
	}
});

test('liveness and wire-level errors (raw link)', async () => {
	const { sim, t, lines, frames, cmd, stop } = rawLink({ livenessMs: 150 });
	try {
		assert.equal((await cmd({ t: 'ping' })).err, 'not_attached');
		assert.equal((await cmd({ t: 'accept', on: true })).err, 'not_attached');
		assert.equal((await cmd({ t: 'hello', proto: 1 })).err, 'proto');
		const hello = await cmd({ t: 'hello', proto: 2 });
		assert.equal(hello.ok, true);
		assert.equal((hello.machine as Record<string, unknown>).proto, 2);
		assert.equal((await cmd({ t: 'get_catalog' })).err, 'bad_command');
		assert.equal((await cmd({ t: 'vend', slot: 1 })).err, 'bad_command', 'price required');
		assert.equal((await cmd({ t: 'led', target: 'rgb', mode: 'on', color: 'red' })).err, 'bad_command');
		assert.equal((await cmd({ t: 'led', target: 'rgb', mode: 'blink', period_ms: 100 })).err, 'bad_command');
		assert.equal((await cmd({ t: 'buzz', pattern: 'siren' })).err, 'bad_command');
		assert.equal((await cmd({ t: 'buzz', tones: [[100, 50]] })).err, 'bad_command');
		assert.equal((await cmd({ t: 'clear_credit', reason: 'x'.repeat(41) })).err, 'bad_command');
		assert.equal((await cmd({ t: 'test_motor', slot: 0 })).err, 'invalid_slot');

		// Missing id → bad_command with id 0; bad CRC → dropped and logged.
		t.writeLine(encodeFrame({ t: 'ping' }));
		await waitFor(() => frames().some((f) => f.t === 'ack' && f.id === 0 && f.err === 'bad_command'), 500);
		t.writeLine('~{"t":"ping","id":1}*0000');
		await waitFor(() => sim.badFrames === 1 && lines.includes('[HOST] bad frame\r'), 500);
		t.writeLine('wifi set home secret');
		await waitFor(() => lines.includes('[CONSOLE] wifi credentials saved\r'), 500);

		// seq starts at 1 and goes up by one per frame
		const seqs = frames().map((f) => f.seq as number);
		assert.equal(seqs[0], 1);
		assert.ok(seqs.every((s, i) => i === 0 || s === seqs[i - 1]! + 1));

		await waitFor(() => !sim.attached, 1000, 'detach');
		await waitFor(() => lines.includes('[HOST] lost\r'), 500, 'logs [HOST] lost');
		assert.equal(sim.insertBill(20), false);
	} finally {
		await stop();
	}

	// With the controller pinging every 30 ms, it stays attached.
	const { sim: sim2, stop: stop2 } = await setup({ livenessMs: 150 }, { pingMs: 30 });
	try {
		await sleep(400);
		assert.equal(sim2.attached, true);
	} finally {
		await stop2();
	}
});

test('re-hello while attached turns acceptance off (accepting event)', async () => {
	const { sim, cmd, frames, stop } = rawLink();
	try {
		await cmd({ t: 'hello', proto: 2 });
		await cmd({ t: 'accept', on: true });
		assert.equal(sim.accepting, true);
		await cmd({ t: 'hello', proto: 2 });
		await waitFor(() => frames().filter((f) => f.t === 'accepting').length === 2, 500);
		const last = frames().filter((f) => f.t === 'accepting').at(-1)!;
		assert.equal(last.accepting, false);
		assert.equal(sim.accepting, false);
	} finally {
		await stop();
	}
});

test('bad frames from the controller are counted, not fatal', async () => {
	const { transport, ctl, stop } = await setup();
	try {
		transport.emit('line', '~{"t":"credit","seq":99,"credit":1}*0000');
		transport.emit('line', '~garbage');
		transport.emit('line', encodeFrame({ t: 'mystery', seq: 99 }));
		transport.emit('line', encodeFrame({ t: 'credit', seq: 99, credit: 5 })); // no source
		assert.equal(ctl.state.badFrames, 4);
		assert.equal(ctl.state.connected, true);
	} finally {
		await stop();
	}
});
