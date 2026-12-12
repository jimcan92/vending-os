import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { connect, setup, waitFor } from './helpers.js';
import { UiServer, parseTime } from '../src/server.js';
import { Store, recordController } from '../src/store.js';

type Msg = Record<string, any>;

test('parseTime accepts epoch ms and ISO dates only', () => {
	assert.equal(parseTime(0), 0);
	assert.equal(parseTime(1_700_000_000_000), 1_700_000_000_000);
	assert.equal(parseTime('2026-12-11T00:00:00Z'), Date.UTC(2026, 11, 11));
	assert.equal(parseTime(-1), null);
	assert.equal(parseTime(1.5), null);
	assert.equal(parseTime('yesterday'), null);
	assert.equal(parseTime('2026-13-45'), null);
	assert.equal(parseTime(null), null);
	assert.equal(parseTime('2026-12-11'.padEnd(50, 'x')), null);
});

test('Store.sales sums cash in, ok vends and failed vends within the range', () => {
	const s = new Store(':memory:');
	try {
		s.cashIn(50, 50, 1000);
		s.cashIn(100, 150, 2000);
		s.cashIn(20, 20, 9000); // outside
		s.vend({ slot: 1, price: 25, result: 'ok', reason: null, creditAfter: 125 });
		s.vend({ slot: 1, price: 25, result: 'ok', reason: null, creditAfter: 100 });
		s.vend({ slot: 3, price: 40, result: 'ok', reason: null, creditAfter: 60 });
		s.vend({ slot: 23, price: 30, result: 'failed', reason: 'jam', creditAfter: 60 });
		s.vend({ slot: 4, price: 30, result: 'refused', reason: 'no_credit', creditAfter: 0 });
		const now = Date.now();
		const r = s.sales(0, now + 1000);
		assert.deepEqual(r.totals, { cash_in: 170, sales: 90, vends: 3, failed: 1 });
		assert.deepEqual(r.items, [
			{ slot: 1, qty: 2, total: 50 },
			{ slot: 3, qty: 1, total: 40 }
		]);
		// 4 vends (ok + failed, not refused) + 3 cash rows, newest first.
		assert.equal(r.recent.length, 7);
		assert.ok(r.recent.every((x, i) => i === 0 || r.recent[i - 1]!.ts >= x.ts));
		assert.equal(r.recent.filter((x) => x.kind === 'cash').length, 3);

		const early = s.sales(0, 2500);
		assert.deepEqual(early.totals, { cash_in: 150, sales: 0, vends: 0, failed: 0 });
		assert.deepEqual(early.items, []);
		assert.equal(s.sales(0, now + 1000, 2).recent.length, 2);
	} finally {
		s.close();
	}
});

test('sales and logs over the WebSocket, with cash in recorded from bill events', async () => {
	const ctx = await setup({ chatterMs: 0, failSlot: 23 });
	const store = new Store(':memory:');
	recordController(store, ctx.ctl);
	const server = new UiServer({ port: 0, controller: ctx.ctl, simulator: ctx.sim, store });
	const { msgs, reply, req } = await connect(server);
	try {
		const t0 = Date.now() - 1;
		await req({ t: 'accept', on: true });
		await req({ t: 'sim_bill', amount: 50 });
		await reply((m) => m.t === 'state' && m.patch.status?.credit === 50);
		await req({ t: 'sim_bill', amount: 100 });
		await reply((m) => m.t === 'state' && m.patch.status?.credit === 150);
		assert.equal((await req({ t: 'vend', slot: 1, price: 50 })).ok, true);
		await reply((m) => m.t === 'event' && m.event.t === 'vend_ok');
		await waitFor(() => ctx.sim.state === 'idle');
		assert.equal((await req({ t: 'vend', slot: 23, price: 100 })).ok, true);
		await reply((m) => m.t === 'event' && m.event.t === 'vend_failed');
		await reply((m) => m.t === 'event' && m.event.t === 'idle' && m.event.after_fault === true);

		// The deduction (150 → 100) must not count as cash in.
		const r = await req({ t: 'sales', from: t0, to: Date.now() + 1000 });
		assert.equal(r.t, 'sales_result');
		assert.deepEqual(r.totals, { cash_in: 150, sales: 50, vends: 1, failed: 1 });
		assert.deepEqual(r.items, [{ slot: 1, qty: 1, total: 50 }], 'slot + price only; the kiosk joins names');
		assert.equal(r.recent.length, 4);
		assert.equal(r.recent[0].kind, 'vend');
		assert.equal(r.recent.find((x: Msg) => x.result === 'failed').amount, 100, 'failed vend keeps its price');
		assert.ok(r.recent.every((x: Msg) => !('name' in x)));
		const cash = r.recent.filter((x: Msg) => x.kind === 'cash').map((x: Msg) => [x.amount, x.credit_after]);
		assert.deepEqual(cash.sort(), [[100, 150], [50, 50]]);

		const r2 = await req({ t: 'sales', from: new Date(t0).toISOString(), to: new Date(Date.now() + 1000).toISOString() });
		assert.equal(r2.totals.cash_in, 150);

		for (const bad of [
			{ t: 'sales', from: 10, to: 5 },
			{ t: 'sales', from: 'x', to: 5 },
			{ t: 'sales', to: 5 },
			{ t: 'logs', limit: 0 },
			{ t: 'logs', limit: 501 },
			{ t: 'logs', limit: 'all' }
		]) {
			assert.equal((await req(bad)).err, 'bad_message');
		}

		const l = await req({ t: 'logs', limit: 3 });
		assert.equal(l.t, 'logs_result');
		assert.equal(l.lines.length, 3);
		assert.ok(l.lines.every((x: Msg) => typeof x.ts === 'number' && typeof x.text === 'string'));
		assert.ok(l.lines[0].ts <= l.lines[2].ts);
		const l2 = await req({ t: 'logs' });
		assert.ok(l2.lines.length >= 3 && l2.lines.length <= 100);
		assert.ok(msgs.length > 0);
	} finally {
		await server.stop();
		await ctx.stop();
		store.close();
	}
});

test('sales and logs answer no_store without a store', async () => {
	const ctx = await setup();
	const server = new UiServer({ port: 0, controller: ctx.ctl, simulator: null });
	const port = await server.start();
	const ws = new WebSocket(`ws://127.0.0.1:${port}`);
	const msgs: Msg[] = [];
	ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
	try {
		await new Promise((r) => ws.once('open', r));
		ws.send(JSON.stringify({ t: 'sales', from: 0, to: 1, id: 1 }));
		ws.send(JSON.stringify({ t: 'logs', id: 2 }));
		await waitFor(() => msgs.filter((m) => m.t === 'error' && m.err === 'no_store').length === 2);
	} finally {
		ws.close();
		await server.stop();
		await ctx.stop();
	}
});
