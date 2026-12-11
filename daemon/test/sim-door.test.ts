import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { setup, waitFor } from './helpers.js';
import { UiServer } from '../src/server.js';

type Msg = Record<string, any>;

async function connect(server: UiServer) {
	const port = await server.start();
	const ws = new WebSocket(`ws://127.0.0.1:${port}`);
	const msgs: Msg[] = [];
	ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
	await new Promise((r, j) => (ws.once('open', r), ws.once('error', j)));
	const reply = (pred: (m: Msg) => boolean) => waitFor(() => msgs.some(pred), 1500).then(() => msgs.find(pred)!);
	return { ws, msgs, reply };
}

test('sim_door flips the simulated door and the controller state follows', async () => {
	const ctx = await setup({ chatterMs: 0 });
	const server = new UiServer({ port: 0, controller: ctx.ctl, simulator: ctx.sim });
	const { ws, msgs, reply } = await connect(server);
	try {
		await waitFor(() => msgs.length > 0);
		assert.equal(msgs[0]!.state.door, null);

		ws.send(JSON.stringify({ t: 'sim_door', open: 'yes', id: 'x' }));
		await reply((m) => m.t === 'error' && m.id === 'x' && m.err === 'bad_message');

		ws.send(JSON.stringify({ t: 'sim_door', open: true, id: 1 }));
		assert.deepEqual(await reply((m) => m.t === 'sim_door_result' && m.id === 1), {
			t: 'sim_door_result', id: 1, ok: true, open: true
		});
		await reply((m) => m.t === 'event' && m.event.t === 'door' && m.event.open === true);
		await reply((m) => m.t === 'state' && m.patch.door?.open === true);
		assert.deepEqual(ctx.ctl.state.door, { open: true });

		ws.send(JSON.stringify({ t: 'sim_door', open: false, id: 2 }));
		await reply((m) => m.t === 'sim_door_result' && m.id === 2);
		await waitFor(() => ctx.ctl.state.door?.open === false);
	} finally {
		ws.close();
		await server.stop();
		await ctx.stop();
	}
});

test('an open door is reported again after the controller reboots', async () => {
	const ctx = await setup({ chatterMs: 0 });
	try {
		await waitFor(() => ctx.ctl.state.connected);
		ctx.sim.setDoor(true);
		await waitFor(() => ctx.ctl.state.door?.open === true);
		const seen: unknown[] = [];
		ctx.ctl.on('change', (st, keys) => keys.includes('door') && seen.push(st.door));
		ctx.sim.reboot();
		await waitFor(() => seen.includes(null));
		await waitFor(() => ctx.ctl.state.connected && ctx.ctl.state.door?.open === true, 3000);
	} finally {
		await ctx.stop();
	}
});

test('sim_door is refused when not running against the simulator', async () => {
	const ctx = await setup();
	const server = new UiServer({ port: 0, controller: ctx.ctl, simulator: null });
	const { ws, reply } = await connect(server);
	try {
		ws.send(JSON.stringify({ t: 'sim_door', open: true }));
		await reply((m) => m.t === 'error' && m.err === 'not_simulator');
	} finally {
		ws.close();
		await server.stop();
		await ctx.stop();
	}
});
