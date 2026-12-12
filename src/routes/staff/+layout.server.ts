import { error, redirect } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';
import { getSettings } from '#lib/server/staff.ts';

export const load: LayoutServerLoad = ({ locals }) => {
	if (locals.staffBlocked) error(404, 'Not Found');
	if (!locals.staff) redirect(303, '/');
	const { staffId, name, role } = locals.staff;
	return { staff: { staffId, name, role }, settings: getSettings() };
};
