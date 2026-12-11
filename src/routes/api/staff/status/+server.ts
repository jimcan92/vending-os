import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { clientIp, hasStaff, isLocked } from '#lib/server/staff.ts';

/** What the PIN pad needs before it opens. No secrets: no lock timing, no account names. */
export const GET: RequestHandler = (event) => {
	const d = daemon();
	return json({
		hasStaff: hasStaff(),
		locked: isLocked(clientIp(event)),
		busy: d.busy,
		signedIn: event.locals.staff !== null
	});
};
