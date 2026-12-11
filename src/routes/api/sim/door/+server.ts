import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { readJsonPost } from '#lib/server/guard.ts';

/** Simulator only: open or close the simulated door switch (for testing door entry). */
export const POST: RequestHandler = async ({ request }) => {
	const body = await readJsonPost(request);
	if (body instanceof Response) return body;

	const d = daemon();
	if (!d.isConnected) return json({ ok: false, err: 'not_connected' }, { status: 503 });
	if (!d.isSimulator) return json({ ok: false, err: 'not_simulator' }, { status: 403 });

	const open = body.open;
	if (typeof open !== 'boolean') return json({ ok: false, err: 'bad_open' }, { status: 400 });

	const reply = await d.request({ t: 'sim_door', open });
	if (!reply) return json({ ok: false, err: 'timeout' }, { status: 504 });
	if (reply.t !== 'sim_door_result') {
		return json({ ok: false, err: String(reply.err ?? 'bad_reply') }, { status: 502 });
	}
	return json(reply.ok === true ? { ok: true } : { ok: false, err: String(reply.err ?? 'refused') });
};
