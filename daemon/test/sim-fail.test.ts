import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, setup, waitFor } from './helpers.js';
import { UiServer } from '../src/server.js';

test('sim_fail picks the faulty slot at runtime: test_done fails there, passes once cleared', async () => {
	const ctx = await setup({ chatterMs: 0, failSlot: 0 });
	const server = new UiServer({ port: 0, controller: ctx.ctl, simulator: ctx.sim });
	const { msgs, reply, req } = await connect(server);
	try {
		await waitFor(() => msgs.length > 0);
		assert.equal(msgs[0]!.sim.fail_slot, 0);

		assert.equal((await req({ t: 'sim_fail', slot: -1 })).err, 'bad_message');
		assert.equal((await req({ t: 'sim_fail', slot: 'x' })).err, 'bad_message');

		const r = await req({ t: 'sim_fail', slot: 7 });
		assert.deepEqual([r.t, r.ok, r.slot], ['sim_fail_result', true, 7]);
		await reply((m) => m.t === 'sim' && m.sim.fail_slot === 7);

		assert.equal((await req({ t: 'test_motor', slot: 7 })).ok, true);
		const bad = await reply((m) => m.t === 'event' && m.event.t === 'test_done' && m.event.slot === 7);
		assert.deepEqual([bad.event.ok, bad.event.motor], [false, 'no-feedback']);
		await waitFor(() => ctx.sim.state === 'idle');

		await req({ t: 'sim_fail', slot: 0 });
		assert.equal((await req({ t: 'test_motor', slot: 7 })).ok, true);
		const good = await reply((m) => m.t === 'event' && m.event.t === 'test_done' && m.event.slot === 7 && m.event.ok === true);
		assert.equal(good.event.motor, 'ok');
	} finally {
		await server.stop();
		await ctx.stop();
	}
});

test('sim_fail is refused without a simulator', async () => {
	const ctx = await setup({ chatterMs: 0 });
	const server = new UiServer({ port: 0, controller: ctx.ctl });
	const { req } = await connect(server);
	try {
		assert.equal((await req({ t: 'sim_fail', slot: 3 })).err, 'not_simulator');
	} finally {
		await server.stop();
		await ctx.stop();
	}
});
