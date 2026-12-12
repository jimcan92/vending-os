import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { auditEvent, db, recentAudit } from '#lib/server/staff.ts';
import { requireStaff, staffPost } from '#lib/server/staff-api.ts';
import { addStaff, disableStaff, enableStaff, getStaff, listStaff, resetPin, StaffError } from '#lib/server/staff-core.js';
import { canManageStaff, canViewAccounts, isRole, type StaffAction } from '#lib/roles.ts';

const forbidden = () => json({ ok: false, err: 'not_allowed', message: 'You cannot change that account.' }, { status: 403 });

/** Owner and admin: staff list and the last 100 audit entries. */
export const GET: RequestHandler = (event) => {
	requireStaff(event, canViewAccounts);
	return json({ ok: true, staff: listStaff(db()), audit: recentAudit(100) });
};

/**
 * Owner and admin (an admin only for staff-role accounts, and its own PIN; see canManageStaff):
 * {action: "add", name, role, pin} | {action: "disable", id} | {action: "enable", id, pin} |
 * {action: "reset_pin", id, pin}.
 */
export const POST: RequestHandler = async (event) => {
	const r = await staffPost(event, canViewAccounts);
	if (r instanceof Response) return r;
	const { body: b, staff: actor } = r;
	try {
		if (b.action === 'add') {
			if (!isRole(b.role)) return json({ ok: false, err: 'bad_role', message: 'Role must be owner, admin or staff.' }, { status: 400 });
			if (!canManageStaff(actor, { role: b.role }, 'add')) return forbidden();
			const id = await addStaff(db(), { name: String(b.name ?? ''), role: b.role, pin: String(b.pin ?? '') });
			auditEvent(event, 'staff_added', `#${id} ${String(b.name).trim()} (${b.role})`);
			return json({ ok: true, id });
		}
		if (b.action !== 'disable' && b.action !== 'enable' && b.action !== 'reset_pin') {
			return json({ ok: false, err: 'bad_action' }, { status: 400 });
		}
		const action: StaffAction = b.action;
		if (!Number.isInteger(b.id)) return json({ ok: false, err: 'bad_id' }, { status: 400 });
		const id = b.id as number;
		const target = getStaff(db(), id);
		if (!target) return json({ ok: false, err: 'not_found', message: 'No such staff account.' }, { status: 404 });
		if (!canManageStaff(actor, target, action)) return forbidden();
		if (action === 'disable') {
			disableStaff(db(), id);
			auditEvent(event, 'staff_disabled', `#${id}`);
		} else if (action === 'enable') {
			await enableStaff(db(), id, String(b.pin ?? ''));
			auditEvent(event, 'staff_enabled', `#${id}`);
		} else {
			await resetPin(db(), id, String(b.pin ?? ''));
			auditEvent(event, 'pin_reset', `#${id}`);
		}
		return json({ ok: true });
	} catch (e) {
		if (e instanceof StaffError) return json({ ok: false, err: e.code, message: e.message }, { status: 400 });
		throw e;
	}
};
