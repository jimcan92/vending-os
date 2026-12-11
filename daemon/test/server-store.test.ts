import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { setup, waitFor } from './helpers.js';
import { UiServer } from '../src/server.js';
import { Store, recordController } from '../src/store.js';

type Msg = Record<string, any>;

test('WS server + store end-to-end with the simulator', async () => {
	const ctx = await setup({ chatterMs: 0 });
	const store = new Store(':memory:', { maxLogs: 5 });
	recordController(store, ctx.ctl);
	const server = new UiServer({ port: 0, controller: ctx.ctl, simulator: ctx.sim });
	const port = await server.start();
	const ws = new WebSocket(`ws://127.0.0.1:${port}`);
	const msgs: Msg[] = [];
	ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
	try {
		await new Promise((r, j) => (ws.once('open', r), ws.once('error', j)));
		await waitFor(() => msgs.length > 0);
		assert.equal(msgs[0]!.t, 'snapshot');
		assert.equal(msgs[0]!.state.catalog.length, 60);
		assert.equal(msgs[0]!.simulator, true);

		const reply = (pred: (m: Msg) => boolean) => waitFor(() => msgs.some(pred), 1500).then(() => msgs.find(pred)!);

		ws.send('not json');
		ws.send(JSON.stringify({ t: 'vend', slot: 'x', id: 'a' }));
		ws.send(JSON.stringify({ t: 'sim_bill', amount: 30, id: 'b' }));
		ws.send(JSON.stringify({ t: 'nope', id: 'c' }));
		await reply((m) => m.t === 'error' && m.id === 'c' && m.err === 'unknown_type');
		assert.equal(msgs.filter((m) => m.t === 'error' && m.err === 'bad_message').length, 3);

		ws.send(JSON.stringify({ t: 'vend', slot: 1, id: 1 }));
		assert.deepEqual(await reply((m) => m.t === 'vend_result' && m.id === 1), {
			t: 'vend_result', id: 1, slot: 1, ok: false, err: 'no_credit'
		});
		ws.send(JSON.stringify({ t: 'sim_bill', amount: 50, id: 2 }));
		assert.equal((await reply((m) => m.t === 'sim_bill_result' && m.id === 2)).ok, true);
		await reply((m) => m.t === 'state' && m.patch.status?.credit === 50);
		ws.send(JSON.stringify({ t: 'vend', slot: 1, id: 3 }));
		assert.equal((await reply((m) => m.t === 'vend_result' && m.id === 3)).ok, true);
		await reply((m) => m.t === 'event' && m.event.t === 'vend_ok');
		await reply((m) => m.t === 'event' && m.event.t === 'idle');

		const vends = store.recentVends();
		assert.equal(vends.length, 2);
		assert.equal(vends[0]!.result, 'ok');
		assert.equal(vends[0]!.credit_after, 25);
		assert.equal(vends[1]!.result, 'refused');
		assert.equal(vends[1]!.reason, 'no_credit');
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

test('sim_bill is refused when not running against the simulator', async () => {
	const ctx = await setup();
	const server = new UiServer({ port: 0, controller: ctx.ctl, simulator: null });
	const port = await server.start();
	const ws = new WebSocket(`ws://127.0.0.1:${port}`);
	const msgs: Msg[] = [];
	ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
	try {
		await new Promise((r) => ws.once('open', r));
		ws.send(JSON.stringify({ t: 'sim_bill', amount: 20 }));
		await waitFor(() => msgs.some((m) => m.t === 'error' && m.err === 'not_simulator'));
	} finally {
		ws.close();
		await server.stop();
		await ctx.stop();
	}
});
