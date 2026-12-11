import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { auditEvent, db, recentAudit } from '#lib/server/staff.ts';
import { requireStaff, staffPost } from '#lib/server/staff-api.ts';
import { addStaff, disableStaff, listStaff, resetPin, StaffError } from '#lib/server/staff-core.js';

/** Owner only: staff list and the last 100 audit entries. */
export const GET: RequestHandler = (event) => {
	requireStaff(event, true);
	return json({ ok: true, staff: listStaff(db()), audit: recentAudit(100) });
};

/** Owner only: {action: "add", name, role, pin} | {action: "disable", id} | {action: "reset_pin", id, pin}. */
export const POST: RequestHandler = async (event) => {
	const r = await staffPost(event, true);
	if (r instanceof Response) return r;
	const b = r.body;
	try {
		switch (b.action) {
			case 'add': {
				const id = await addStaff(db(), {
					name: String(b.name ?? ''),
					role: b.role === 'owner' ? 'owner' : b.role === 'staff' ? 'staff' : ('x' as 'staff'),
					pin: String(b.pin ?? '')
				});
				auditEvent(event, 'staff_added', `#${id} ${String(b.name).trim()} (${String(b.role)})`);
				return json({ ok: true, id });
			}
			case 'disable': {
				if (!Number.isInteger(b.id)) return json({ ok: false, err: 'bad_id' }, { status: 400 });
				disableStaff(db(), b.id as number);
				auditEvent(event, 'staff_disabled', `#${b.id}`);
				return json({ ok: true });
			}
			case 'reset_pin': {
				if (!Number.isInteger(b.id)) return json({ ok: false, err: 'bad_id' }, { status: 400 });
				await resetPin(db(), b.id as number, String(b.pin ?? ''));
				auditEvent(event, 'pin_reset', `#${b.id}`);
				return json({ ok: true });
			}
			default:
				return json({ ok: false, err: 'bad_action' }, { status: 400 });
		}
	} catch (e) {
		if (e instanceof StaffError) return json({ ok: false, err: e.code, message: e.message }, { status: 400 });
		throw e;
	}
};
