import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, setup, waitFor } from './helpers.js';
import { UiServer } from '../src/server.js';
import { Store, recordController } from '../src/store.js';

type Msg = Record<string, any>;

test('WS server + store end-to-end with the simulator', async () => {
	const ctx = await setup({ chatterMs: 0 });
	const store = new Store(':memory:', { maxLogs: 5 });
	recordController(store, ctx.ctl);
	const server = new UiServer({ port: 0, controller: ctx.ctl, simulator: ctx.sim });
	const { ws, msgs, reply, req } = await connect(server);
	try {
		await waitFor(() => msgs.length > 0);
		const snap = msgs[0]!;
		assert.equal(snap.t, 'snapshot');
		assert.equal(snap.simulator, true);
		assert.equal(snap.state.machine.proto, 2);
		assert.equal(snap.state.catalog, undefined, 'no catalog in v2');
		assert.equal(snap.state.status.door_open, false);
		assert.equal(snap.sim.offline, true);
		assert.equal(snap.sim.leds.rgb.mode, 'pulse');

		ws.send('not json');
		ws.send(JSON.stringify({ t: 'nope', id: 'c' }));
		await reply((m) => m.t === 'error' && m.id === 'c' && m.err === 'unknown_type');
		for (const bad of [
			{ t: 'vend', slot: 'x', price: 50 },
			{ t: 'vend', slot: 1 },
			{ t: 'vend', slot: 1, price: 0 },
			{ t: 'vend', slot: 1, price: 10001 },
			{ t: 'vend', slot: 0, price: 50 },
			{ t: 'test_motor', slot: 1.5 },
			{ t: 'accept', on: 'yes' },
			{ t: 'led', target: 'rgb', mode: 'on', color: 'green' },
			{ t: 'led', target: 'rgb' },
			{ t: 'buzz' },
			{ t: 'buzz', pattern: 'ok', tones: [[1000, 10]] },
			{ t: 'buzz', tones: [[9000, 10]] },
			{ t: 'clear_credit' },
			{ t: 'clear_credit', reason: '   ' },
			{ t: 'clear_credit', reason: 'x'.repeat(41) },
			{ t: 'sim_bill', amount: 30 },
			{ t: 'sim_door', open: 1 }
		]) {
			const r = await req(bad);
			assert.deepEqual([r.t, r.err], ['error', 'bad_message'], JSON.stringify(bad));
		}
		assert.equal(msgs.filter((m) => m.t === 'error' && m.err === 'bad_message').length, 18);

		assert.deepEqual(await req({ t: 'vend', slot: 1, price: 50 }), {
			t: 'vend_result', id: 'r17', slot: 1, price: 50, ok: false, err: 'no_credit'
		});
		assert.deepEqual(await req({ t: 'sim_bill', amount: 50 }), {
			t: 'sim_bill_result', id: 'r18', amount: 50, ok: false, err: 'not_accepting'
		});
		assert.deepEqual(await req({ t: 'accept', on: true }), { t: 'accept_result', id: 'r19', on: true, ok: true, accepting: true });
		await reply((m) => m.t === 'event' && m.event.t === 'accepting' && m.event.accepting === true);
		await reply((m) => m.t === 'sim' && m.sim.accepting === true);
		assert.equal((await req({ t: 'sim_bill', amount: 50 })).ok, true);
		await reply((m) => m.t === 'event' && m.event.t === 'bill' && m.event.amount === 50);
		await reply((m) => m.t === 'state' && m.patch.status?.credit === 50);
		const v = await req({ t: 'vend', slot: 1, price: 50 });
		assert.deepEqual([v.t, v.ok, v.slot, v.price], ['vend_result', true, 1, 50]);
		await reply((m) => m.t === 'event' && m.event.t === 'vend_ok');
		await reply((m) => m.t === 'event' && m.event.t === 'idle');

		const vends = store.recentVends();
		assert.equal(vends.length, 2);
		assert.deepEqual([vends[0]!.result, vends[0]!.slot, vends[0]!.price, vends[0]!.credit_after], ['ok', 1, 50, 0]);
		assert.deepEqual([vends[1]!.result, vends[1]!.reason, vends[1]!.price], ['refused', 'no_credit', 50]);
		assert.equal(vends[0]!.stock_after, null);
		assert.equal(store.count('cash_in'), 1);
		assert.ok(store.count('frames') > 5);
		assert.ok(store.count('logs') > 0);
		store.trim('logs', 5);
		assert.ok(store.count('logs') <= 5);
	} finally {
		ws.close();
		await server.stop();
		await ctx.stop();
		store.close();
	}
});

test('test_motor, led, buzz, clear_credit, sim_reboot and sample_products over the WebSocket', async () => {
	const ctx = await setup({ chatterMs: 0, failSlot: 23 });
	const server = new UiServer({ port: 0, controller: ctx.ctl, simulator: ctx.sim });
	const { msgs, reply, req } = await connect(server);
	try {
		const tm = await req({ t: 'test_motor', slot: 9 });
		assert.deepEqual([tm.t, tm.ok, tm.slot], ['test_motor_result', true, 9]);
		await reply((m) => m.t === 'event' && m.event.t === 'test_done' && m.event.slot === 9 && m.event.ok === true);
		await waitFor(() => ctx.sim.state === 'idle');
		const bad = await req({ t: 'test_motor', slot: 61 });
		assert.deepEqual([bad.ok, bad.err], [false, 'invalid_slot']);

		assert.deepEqual(await req({ t: 'led', target: 'rgb', mode: 'pulse', color: '#2962FF', period_ms: 1200 }), {
			t: 'led_result', id: 'r2', ok: true
		});
		await reply((m) => m.t === 'sim' && m.sim.offline === false && m.sim.leds.rgb.color === '#2962FF');
		assert.equal((await req({ t: 'buzz', pattern: 'attention' })).ok, true);
		await reply((m) => m.t === 'sim' && m.sim.buzz?.pattern === 'attention');
		assert.equal((await req({ t: 'buzz', tones: [[2000, 30], [0, 20]] })).ok, true);
		await reply((m) => m.t === 'sim' && m.sim.buzz === null);

		await req({ t: 'accept', on: true });
		await req({ t: 'sim_bill', amount: 100 });
		await req({ t: 'sim_bill', amount: 20 });
		await waitFor(() => ctx.ctl.state.status?.credit === 120);
		assert.deepEqual(await req({ t: 'clear_credit', reason: 'refund by ana' }), {
			t: 'clear_credit_result', id: 'r8', ok: true, cleared: 120
		});
		await reply((m) => m.t === 'event' && m.event.t === 'credit' && m.event.source === 'clear');

		await req({ t: 'sim_bill', amount: 200 });
		await waitFor(() => ctx.ctl.state.status?.credit === 200);
		assert.deepEqual(await req({ t: 'sim_reboot' }), { t: 'sim_reboot_result', id: 'r10', ok: true });
		await reply((m) => m.t === 'event' && m.event.t === 'boot' && m.event.credit === 200);
		await reply((m) => m.t === 'state' && m.patch.connected === false);
		await waitFor(() => ctx.ctl.state.connected && ctx.ctl.state.status?.credit === 200, 2000, 'resynced');
		await waitFor(() => ctx.sim.accepting, 1000, 'accept wish re-applied by the daemon');

		const sp = await req({ t: 'sample_products' });
		assert.equal(sp.t, 'sample_products_result');
		assert.equal(sp.items.length, 60);
		assert.equal(new Set(sp.items.map((i: Msg) => i.name)).size, 20);
		assert.ok(sp.items.every((i: Msg) => i.price === 50 || i.price === 100));
		assert.deepEqual(Object.keys(sp.items[0]).sort(), ['available', 'col', 'name', 'price', 'row', 'size', 'slot', 'stock']);
		assert.ok(msgs.length > 0);
	} finally {
		await server.stop();
		await ctx.stop();
	}
});

test('the last WebSocket client leaving turns bill acceptance off', async () => {
	const ctx = await setup({ chatterMs: 0 });
	const server = new UiServer({ port: 0, controller: ctx.ctl, simulator: ctx.sim });
	const a = await connect(server);
	const b = await connect(server, a.port);
	try {
		await a.req({ t: 'accept', on: true });
		assert.equal(ctx.sim.accepting, true);
		b.ws.close();
		await new Promise((r) => setTimeout(r, 100));
		assert.equal(ctx.sim.accepting, true, 'one screen still connected');
		a.ws.close();
		await waitFor(() => !ctx.sim.accepting, 1000, 'acceptance off');
	} finally {
		await server.stop();
		await ctx.stop();
	}
});

test('sim_* requests are refused when not running against the simulator', async () => {
	const ctx = await setup();
	const server = new UiServer({ port: 0, controller: ctx.ctl, simulator: null });
	const { ws, msgs, req } = await connect(server);
	try {
		await waitFor(() => msgs.length > 0);
		assert.equal(msgs[0]!.simulator, false);
		assert.equal(msgs[0]!.sim, null);
		for (const body of [{ t: 'sim_bill', amount: 20 }, { t: 'sim_door', open: true }, { t: 'sim_reboot' }]) {
			const r = await req(body);
			assert.deepEqual([r.t, r.err], ['error', 'not_simulator']);
		}
	} finally {
		ws.close();
		await server.stop();
		await ctx.stop();
	}
});
