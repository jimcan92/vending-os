import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, setup, waitFor } from './helpers.js';
import { UiServer } from '../src/server.js';

test('sim_door flips the simulated door: status.door_open, acceptor inhibited, vend refused, test allowed', async () => {
	const ctx = await setup({ chatterMs: 0 });
	const server = new UiServer({ port: 0, controller: ctx.ctl, simulator: ctx.sim });
	const { msgs, reply, req } = await connect(server);
	try {
		await waitFor(() => msgs.length > 0);
		assert.equal(msgs[0]!.state.status.door_open, false);
		assert.equal(msgs[0]!.sim.door_open, false);

		assert.equal((await req({ t: 'sim_door', open: 'yes' })).err, 'bad_message');
		await req({ t: 'accept', on: true });
		await req({ t: 'sim_bill', amount: 100 });
		await waitFor(() => ctx.ctl.state.status?.credit === 100);

		const r = await req({ t: 'sim_door', open: true });
		assert.deepEqual([r.t, r.ok, r.open], ['sim_door_result', true, true]);
		await reply((m) => m.t === 'event' && m.event.t === 'door' && m.event.open === true);
		await reply((m) => m.t === 'sim' && m.sim.door_open === true);
		await waitFor(() => ctx.ctl.state.status?.door_open === true && ctx.ctl.state.status.accepting === false);
		assert.deepEqual([(await req({ t: 'sim_bill', amount: 20 })).ok], [false]);

		const v = await req({ t: 'vend', slot: 3, price: 50 });
		assert.deepEqual([v.ok, v.err], [false, 'door_open']);
		const tm = await req({ t: 'test_motor', slot: 3 });
		assert.equal(tm.ok, true, 'test_motor is allowed with the door open');
		await reply((m) => m.t === 'event' && m.event.t === 'test_done' && m.event.ok === true);
		await waitFor(() => ctx.sim.state === 'idle');
		assert.equal(ctx.sim.credit, 100, 'test runs take no credit');

		await req({ t: 'sim_door', open: false });
		await waitFor(() => ctx.ctl.state.status?.door_open === false && ctx.ctl.state.status.accepting === true, 1000);
	} finally {
		await server.stop();
		await ctx.stop();
	}
});

test('door state is re-read after the controller reboots', async () => {
	const ctx = await setup({ chatterMs: 0 });
	try {
		ctx.sim.setDoor(true);
		await waitFor(() => ctx.ctl.state.status?.door_open === true);
		let detached = false;
		ctx.ctl.on('change', (st, keys) => keys.includes('connected') && !st.connected && (detached = true));
		ctx.sim.reboot();
		await waitFor(() => detached, 1000, 'detached on reboot');
		await waitFor(() => ctx.ctl.state.connected && ctx.ctl.state.status?.door_open === true, 3000);
		ctx.sim.setDoor(false);
		await waitFor(() => ctx.ctl.state.status?.door_open === false);
	} finally {
		await ctx.stop();
	}
});
