import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { readJsonPost } from '#lib/server/guard.ts';
import { brain } from '#lib/server/kiosk-brain.ts';
import { pinLogin } from '#lib/server/staff.ts';

const STATUS = { locked: 429, wrong_pin: 401, bad_pin: 400, no_staff: 409 } as const;

export const POST: RequestHandler = async (event) => {
	const body = await readJsonPost(event.request);
	if (body instanceof Response) return body;
	// Never while a customer has credit or a vend is running.
	if (daemon().busy) return json({ ok: false, err: 'busy' }, { status: 409 });
	const r = await pinLogin(event, body.pin, daemon().doorOpen);
	// Staff mode: bills off, white light, a short "ok" beep.
	if (r.ok) brain().staffChanged(true);
	return r.ok ? json({ ok: true }) : json(r, { status: STATUS[r.err] });
};
