import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { brain } from '#lib/server/kiosk-brain.ts';
import { validSlot } from '#lib/server/products.ts';
import { auditEvent } from '#lib/server/staff.ts';
import { staffPost } from '#lib/server/staff-api.ts';

/** {slot} → run that motor once without a sale (allowed with the door open). Waits for the result. */
export const POST: RequestHandler = async (event) => {
	const r = await staffPost(event);
	if (r instanceof Response) return r;
	const slot = r.body.slot;
	if (!validSlot(slot)) return json({ ok: false, err: 'bad_slot' }, { status: 400 });
	const res = await brain().testMotor(slot);
	auditEvent(event, 'motor_test', `slot ${slot}: ${res.ok ? 'ok' : res.err}${res.motor ? ` (${res.motor})` : ''}`);
	return json({ ...res, slot });
};
