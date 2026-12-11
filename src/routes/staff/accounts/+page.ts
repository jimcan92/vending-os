import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';
import { staffGet } from '#lib/staff-client.ts';

export interface StaffRow {
	id: number;
	name: string;
	role: 'owner' | 'staff';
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
	if (staff.role !== 'owner') redirect(303, '/staff');
	return await staffGet<{ ok: boolean; staff: StaffRow[]; audit: AuditRow[] }>(fetch, '/api/staff/accounts');
};
