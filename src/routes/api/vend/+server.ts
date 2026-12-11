import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { readJsonPost } from '#lib/server/guard.ts';

export const POST: RequestHandler = async ({ request }) => {
	const body = await readJsonPost(request);
	if (body instanceof Response) return body;

	const slot = body.slot;
	if (!Number.isInteger(slot) || (slot as number) < 1 || (slot as number) > 999) {
		return json({ ok: false, err: 'bad_slot' }, { status: 400 });
	}
	const d = daemon();
	if (!d.isConnected) return json({ ok: false, err: 'not_connected' }, { status: 503 });

	const reply = await d.request({ t: 'vend', slot });
	if (!reply) return json({ ok: false, err: 'timeout' }, { status: 504 });
	if (reply.t !== 'vend_result') {
		return json({ ok: false, err: String(reply.err ?? 'bad_reply') }, { status: 502 });
	}
	return json(reply.ok === true ? { ok: true } : { ok: false, err: String(reply.err ?? 'refused') });
};
