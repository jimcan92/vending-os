// Guards for /api/staff/* endpoints (the access gate itself runs in hooks.server.ts).
import { error, json, type RequestEvent } from '@sveltejs/kit';
import { readJsonPost } from './guard';
import type { StaffSession } from './staff';

/** Session of a GET request, or a 401/403 error. */
export function requireStaff(event: RequestEvent, owner = false): StaffSession {
	const s = event.locals.staff;
	if (!s) error(401, 'not_signed_in');
	if (owner && s.role !== 'owner') error(403, 'owner_only');
	return s;
}

/** Same Origin/Host + JSON checks as the other POST endpoints, plus a valid session (and role). */
export async function staffPost(
	event: RequestEvent,
	owner = false
): Promise<{ body: Record<string, unknown>; staff: StaffSession } | Response> {
	const body = await readJsonPost(event.request);
	if (body instanceof Response) return body;
	const staff = event.locals.staff;
	if (!staff) return json({ ok: false, err: 'not_signed_in' }, { status: 401 });
	if (owner && staff.role !== 'owner') return json({ ok: false, err: 'owner_only' }, { status: 403 });
	return { body, staff };
}
