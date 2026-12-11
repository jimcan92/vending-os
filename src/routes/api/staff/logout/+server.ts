import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { readJsonPost } from '#lib/server/guard.ts';
import { auditEvent, endSession } from '#lib/server/staff.ts';

export const POST: RequestHandler = async (event) => {
	const body = await readJsonPost(event.request);
	if (body instanceof Response) return body;
	if (event.locals.staff) {
		auditEvent(event, 'logout', typeof body.reason === 'string' ? body.reason.slice(0, 20) : null);
	}
	endSession(event);
	return json({ ok: true });
};
