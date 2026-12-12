import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';
import { staffGet } from '#lib/staff-client.ts';
import { canViewAccounts, type Role } from '#lib/roles.ts';

export interface StaffRow {
	id: number;
	name: string;
	role: Role;
	created_at: number;
	disabled: number;
}
export interface AuditRow {
	id: number;
	ts: number;
	ip: string | null;
	kind: string;
	staff_id: number | null;
	detail: string | null;
	staff_name: string | null;
}

export const load: PageLoad = async ({ fetch, parent }) => {
	const { staff } = await parent();
	if (!canViewAccounts(staff.role)) redirect(303, '/staff');
	const r = await staffGet<{ ok: boolean; staff: StaffRow[]; audit: AuditRow[] }>(fetch, '/api/staff/accounts');
	// `staff` (the account list) shadows the layout's signed-in staff; keep that as `me`.
	return { ...r, me: staff };
};
