import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { auditEvent, getSettings, saveSettings } from '#lib/server/staff.ts';
import { requireStaff, staffPost } from '#lib/server/staff-api.ts';
import { SettingsError } from '#lib/settings.ts';
import { canEditSettings } from '#lib/roles.ts';

export const GET: RequestHandler = (event) => {
	const s = requireStaff(event);
	return json({ ok: true, settings: getSettings(), canEdit: canEditSettings(s.role) });
};

/** Owner and admin: {settings} with all four groups. */
export const POST: RequestHandler = async (event) => {
	const r = await staffPost(event, canEditSettings);
	if (r instanceof Response) return r;
	try {
		const settings = saveSettings(r.body.settings, r.staff.staffId);
		auditEvent(event, 'settings_saved');
		return json({ ok: true, settings });
	} catch (e) {
		if (e instanceof SettingsError || e instanceof TypeError) {
			return json({ ok: false, err: 'invalid', message: e.message }, { status: 400 });
		}
		throw e;
	}
};
