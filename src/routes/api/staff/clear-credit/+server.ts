import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { auditEvent } from '#lib/server/staff.ts';
import { staffPost } from '#lib/server/staff-api.ts';
import { canClearCredit } from '#lib/roles.ts';

const MAX_REASON_BYTES = 40;

/** Cut a string to at most `max` UTF-8 bytes without splitting a character. */
function clipBytes(s: string, max: number): string {
	const enc = new TextEncoder();
	let out = '';
	for (const ch of s) {
		if (enc.encode(out + ch).length > max) break;
		out += ch;
	}
	return out;
}

/** Owner and admin: {reason} → clear the credit held in the controller (e.g. after a refund). */
export const POST: RequestHandler = async (event) => {
	const r = await staffPost(event, canClearCredit);
	if (r instanceof Response) return r;
	const reason = typeof r.body.reason === 'string' ? r.body.reason.trim().replace(/[\u0000-\u001f]/g, ' ') : '';
	if (reason.length < 3 || reason.length > 80) {
		return json({ ok: false, err: 'bad_reason', message: 'Reason: 3–80 characters' }, { status: 400 });
	}
	const d = daemon();
	if (!d.isConnected) return json({ ok: false, err: 'not_connected' }, { status: 503 });
	const before = d.controllerState?.status?.credit ?? null;
	// The controller logs the reason (≤ 40 bytes): who + why. The full reason goes to the audit log.
	const wire = clipBytes(`${reason} by ${r.staff.name}`.replace(/\s+/g, ' '), MAX_REASON_BYTES);
	const reply = await d.request({ t: 'clear_credit', reason: wire });
	if (!reply) return json({ ok: false, err: 'timeout' }, { status: 504 });
	if (reply.t !== 'clear_credit_result' || reply.ok !== true) {
		const err = String(reply.err ?? 'refused');
		auditEvent(event, 'credit_clear_failed', `${err}; reason: ${reason}`);
		return json({ ok: false, err }, { status: 409 });
	}
	const cleared = typeof reply.cleared === 'number' ? reply.cleared : before;
	auditEvent(event, 'credit_cleared', `${cleared ?? '?'} cleared; reason: ${reason}`);
	return json({ ok: true, cleared });
};
