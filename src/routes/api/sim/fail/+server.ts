import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { readJsonPost } from '#lib/server/guard.ts';

/** Simulator only: {slot} → every run of that slot ends in a motor fault from now on (0 = none). */
export const POST: RequestHandler = async ({ request }) => {
	const body = await readJsonPost(request);
	if (body instanceof Response) return body;

	const d = daemon();
	if (!d.isConnected) return json({ ok: false, err: 'not_connected' }, { status: 503 });
	if (!d.isSimulator) return json({ ok: false, err: 'not_simulator' }, { status: 403 });

	const slot = body.slot;
	if (!Number.isInteger(slot) || (slot as number) < 0 || (slot as number) > 999) {
		return json({ ok: false, err: 'bad_slot' }, { status: 400 });
	}
	const reply = await d.request({ t: 'sim_fail', slot });
	if (!reply) return json({ ok: false, err: 'timeout' }, { status: 504 });
	if (reply.t !== 'sim_fail_result') {
		return json({ ok: false, err: String(reply.err ?? 'bad_reply') }, { status: 502 });
	}
	return json({ ok: true, slot });
};
