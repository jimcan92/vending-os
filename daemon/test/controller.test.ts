import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, waitFor } from './helpers.js';
import { Simulator } from '../src/simulator.js';
import { SimTransport } from '../src/transport.js';
import { encodeFrame, parseLine } from '../src/protocol.js';
import type { ControllerEvent } from '../src/protocol.js';

test('hello → catalog → bill → vend ok → stock decremented', async () => {
	const { sim, ctl, logs, stop } = await setup();
	try {
		assert.equal(ctl.state.machine?.slots, 60);
		assert.equal(ctl.state.machine?.proto, 1);
		assert.ok(logs.some((l) => l.startsWith('[BOOT]')), 'boot log lines are surfaced');
		assert.ok(logs.includes('[PULSE] acceptor ready ~ mode jumper=pulse'), "a '~' inside a log line stays a log line");
		assert.equal(ctl.state.badFrames, 0);

		const item = ctl.state.catalog.find((i) => i.slot === 1)!;
		assert.ok(item.stock > 0 && item.available);
		const events: ControllerEvent[] = [];
		ctl.on('event', (e) => events.push(e));

		assert.equal(sim.insertBill(20), true);
		assert.equal(sim.insertBill(20), true);
		await waitFor(() => ctl.state.status?.credit === 40, 1000, 'credit 40');

		const r = await ctl.vend(1);
		assert.deepEqual(r, { ok: true, slot: 1 });
		await waitFor(() => events.some((e) => e.t === 'idle'), 1000, 'idle');
		const ok = events.find((e) => e.t === 'vend_ok');
		assert.ok(ok && ok.t === 'vend_ok');
		assert.equal(ok.credit, 40 - item.price);
		assert.equal(ctl.state.status?.credit, 40 - item.price);
		assert.equal(ctl.state.catalog.find((i) => i.slot === 1)!.stock, item.stock - 1);
		assert.deepEqual(
			events.map((e) => e.t),
			['credit', 'credit', 'vend_started', 'credit', 'vend_ok', 'idle']
		);
		await waitFor(() => ctl.state.status?.state === 'idle', 1000);
	} finally {
		await stop();
	}
});

test('vend refused: no_credit, sold_out, unavailable, invalid_slot', async () => {
	const { sim, ctl, stop } = await setup();
	try {
		const refused: [number, string][] = [];
		ctl.on('vend_refused', (s, e) => refused.push([s, e]));
		assert.deepEqual(await ctl.vend(1), { ok: false, err: 'no_credit' });
		sim.insertBill(100);
		await waitFor(() => ctl.state.status?.credit === 100);
		const soldOut = ctl.state.catalog.find((i) => i.stock === 0)!;
		assert.deepEqual(await ctl.vend(soldOut.slot), { ok: false, err: 'sold_out' });
		assert.deepEqual(await ctl.vend(37), { ok: false, err: 'unavailable' });
		assert.deepEqual(await ctl.vend(61), { ok: false, err: 'invalid_slot' });
		assert.equal(sim.credit, 100);
		assert.equal(refused.length, 4);
	} finally {
		await stop();
	}
});

test('vend refused while busy', async () => {
	const { sim, ctl, stop } = await setup({ vendMs: 200 });
	try {
		sim.insertBill(100);
		await waitFor(() => ctl.state.status?.credit === 100);
		assert.equal((await ctl.vend(1)).ok, true);
		assert.deepEqual(await ctl.vend(2), { ok: false, err: 'busy' });
		assert.equal(sim.insertBill(20), false, 'acceptor inhibited while the motor runs');
	} finally {
		await stop();
	}
});

test('vend fault keeps credit', async () => {
	const { sim, ctl, stop } = await setup({ failSlot: 23 });
	try {
		const events: ControllerEvent[] = [];
		ctl.on('event', (e) => events.push(e));
		sim.insertBill(50);
		await waitFor(() => ctl.state.status?.credit === 50);
		const before = ctl.state.catalog.find((i) => i.slot === 23)!.stock;
		assert.equal((await ctl.vend(23)).ok, true);
		await waitFor(() => events.some((e) => e.t === 'idle'), 1000, 'idle after fault');
		const failed = events.find((e) => e.t === 'vend_failed');
		assert.ok(failed && failed.t === 'vend_failed');
		assert.equal(failed.credit, 50);
		assert.ok(failed.reason.length > 0 && failed.motor.length > 0);
		const idle = events.find((e) => e.t === 'idle');
		assert.ok(idle && idle.t === 'idle' && idle.after_fault === true);
		assert.equal(ctl.state.status?.credit, 50);
		assert.equal(ctl.state.catalog.find((i) => i.slot === 23)!.stock, before);
		assert.match(ctl.state.lastError ?? '', /vend failed on slot 23/);
	} finally {
		await stop();
	}
});

test('start_failed refusal emits vend_start_failed', async () => {
	const { sim, ctl, stop } = await setup({ startFailSlot: 2 });
	try {
		const events: string[] = [];
		ctl.on('event', (e) => events.push(e.t));
		sim.insertBill(50);
		await waitFor(() => ctl.state.status?.credit === 50);
		assert.deepEqual(await ctl.vend(2), { ok: false, err: 'start_failed' });
		// The ack goes out first; the event follows it.
		await waitFor(() => events.includes('vend_start_failed'), 500, 'vend_start_failed');
	} finally {
		await stop();
	}
});

test('seq gap triggers resync (get_status + get_catalog)', async () => {
	const { sim, ctl, stop } = await setup();
	try {
		const sent: string[] = [];
		ctl.on('frame', (dir, msg) => dir === 'tx' && sent.push(String(msg.t)));
		// Change stock "silently" and lose frames: only a resync can reveal it.
		sim.catalog[0]!.stock = 0;
		sim.credit = 70;
		sim.loseFrames(3);
		sim.insertBill(20); // this frame arrives with a gap
		await waitFor(() => ctl.state.catalog[0]!.stock === 0 && ctl.state.status?.credit === 90, 1000, 'resync');
		assert.ok(sent.includes('get_status') && sent.includes('get_catalog'));
		assert.equal(ctl.state.connected, true);
	} finally {
		await stop();
	}
});

test('catalog_changed re-reads the catalog', async () => {
	const { sim, ctl, stop } = await setup();
	try {
		sim.editSlot(5, { stock: 4, price: 30 });
		await waitFor(() => ctl.state.catalog[4]!.stock === 4, 1000, 'catalog refresh');
		assert.equal(ctl.state.catalog[4]!.price, 30);
	} finally {
		await stop();
	}
});

test('controller reboot: re-hello and resync', async () => {
	const { sim, ctl, stop } = await setup();
	try {
		sim.insertBill(20);
		await waitFor(() => ctl.state.status?.credit === 20);
		const sent: string[] = [];
		ctl.on('frame', (dir, msg) => dir === 'tx' && sent.push(String(msg.t)));
		sim.reboot();
		await waitFor(() => sent.includes('hello'), 1000, 're-hello');
		await waitFor(() => ctl.state.connected && ctl.state.status?.credit === 0, 1000, 'resynced after reboot');
		assert.equal(sim.attached, true);
	} finally {
		await stop();
	}
});

test('bad frames from the controller are counted, not fatal', async () => {
	const { transport, ctl, stop } = await setup();
	try {
		transport.emit('line', '~{"t":"credit","seq":99,"credit":1}*0000');
		transport.emit('line', '~garbage');
		const unknownType = encodeFrame({ t: 'mystery', seq: 99 });
		transport.emit('line', unknownType);
		assert.equal(ctl.state.badFrames, 3);
		assert.equal(ctl.state.connected, true);
	} finally {
		await stop();
	}
});

test('liveness: simulator detaches when pings stop, stays attached while pinged', async () => {
	// Raw link, no Controller: hello once, then silence.
	const sim = new Simulator({ livenessMs: 150, hostRequired: true });
	const t = new SimTransport(sim);
	const lines: string[] = [];
	t.on('line', (l) => lines.push(l));
	t.start();
	assert.equal(sim.accepting, false, 'host_required: inhibited until a host attaches');
	t.writeLine(encodeFrame({ t: 'ping', id: 1 }));
	await waitFor(() => lines.some((l) => l.includes('"not_attached"')), 500, 'not_attached');
	t.writeLine(encodeFrame({ t: 'hello', id: 2, proto: 1 }));
	await waitFor(() => sim.attached, 500, 'attached');
	assert.equal(sim.accepting, true);
	const ack = lines.map((l) => parseLine(l)).find((p) => p.kind === 'frame' && p.msg.id === 2);
	assert.ok(ack && ack.kind === 'frame' && ack.msg.ok === true && typeof ack.msg.machine === 'object');
	await waitFor(() => !sim.attached, 1000, 'detach');
	// SimTransport delivers lines asynchronously, so the log can trail the flag.
	await waitFor(() => lines.includes('[HOST] lost\r'), 500, 'logs [HOST] lost');
	assert.equal(sim.accepting, false, 'acceptor inhibited after host lost');
	assert.equal(sim.insertBill(20), false);
	// Wrong proto is refused
	t.writeLine(encodeFrame({ t: 'hello', id: 3, proto: 2 }));
	await waitFor(() => lines.some((l) => l.includes('"proto"')), 500, 'proto err');
	await t.stop();

	// With the controller pinging every 30 ms, it stays attached.
	const { sim: sim2, stop } = await setup({ livenessMs: 150 }, { pingMs: 30 });
	try {
		await new Promise((r) => setTimeout(r, 400));
		assert.equal(sim2.attached, true);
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

test('console commands and bad frames on the host→controller side', async () => {
	const sim = new Simulator();
	const t = new SimTransport(sim);
	const lines: string[] = [];
	t.on('line', (l) => lines.push(l));
	t.start();
	t.writeLine('host require on');
	t.writeLine('~{"t":"ping","id":1}*0000');
	await waitFor(() => sim.hostRequired && sim.badFrames === 1, 500);
	assert.ok(lines.includes('[HOST] bad frame\r'));
	t.writeLine(encodeFrame({ t: 'hello', id: 5, proto: 1 }));
	t.writeLine(encodeFrame({ t: 'refund', id: 6 }));
	await waitFor(() => lines.some((l) => l.includes('"bad_command"')), 500);
	await t.stop();
});
