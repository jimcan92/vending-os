// Guards for /api/staff/* endpoints (the access gate itself runs in hooks.server.ts).
import { error, json, type RequestEvent } from '@sveltejs/kit';
import { readJsonPost } from './guard';
import type { Role } from '#lib/roles.ts';
import type { StaffSession } from './staff';

/** A capability check from #lib/roles.ts (e.g. canEditCatalog); omitted = any signed-in role. */
type Can = (role: Role) => boolean;

/** Session of a GET request, or a 401/403 error. */
export function requireStaff(event: RequestEvent, can?: Can): StaffSession {
	const s = event.locals.staff;
	if (!s) error(401, 'not_signed_in');
	if (can && !can(s.role)) error(403, 'not_allowed');
	return s;
}

/** Same Origin/Host + JSON checks as the other POST endpoints, plus a valid session (and role). */
export async function staffPost(
	event: RequestEvent,
	can?: Can
): Promise<{ body: Record<string, unknown>; staff: StaffSession } | Response> {
	const body = await readJsonPost(event.request);
	if (body instanceof Response) return body;
	const staff = event.locals.staff;
	if (!staff) return json({ ok: false, err: 'not_signed_in' }, { status: 401 });
	if (can && !can(staff.role)) return json({ ok: false, err: 'not_allowed' }, { status: 403 });
	return { body, staff };
}
