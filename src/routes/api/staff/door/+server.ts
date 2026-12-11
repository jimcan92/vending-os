import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { readJsonPost } from '#lib/server/guard.ts';
import { auditEvent, doorLogin } from '#lib/server/staff.ts';

/**
 * Door entry (pending firmware): with the machine door open, a single tap on the header logo
 * opens staff mode without a PIN. The door state is taken from the daemon, never from the
 * browser. Until the controller sends `door {open}` events this always answers door_closed.
 */
export const POST: RequestHandler = async (event) => {
	const body = await readJsonPost(event.request);
	if (body instanceof Response) return body;
	const d = daemon();
	if (!d.doorOpen) {
		auditEvent(event, 'door_refused', 'door closed');
		return json({ ok: false, err: 'door_closed' }, { status: 403 });
	}
	if (d.busy) return json({ ok: false, err: 'busy' }, { status: 409 });
	doorLogin(event);
	return json({ ok: true });
};
