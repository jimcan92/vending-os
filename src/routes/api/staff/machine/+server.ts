import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { brain } from '#lib/server/kiosk-brain.ts';
import { requireStaff } from '#lib/server/staff-api.ts';
import { canClearCredit } from '#lib/roles.ts';

/** GET [?logs=N] → daemon/controller snapshot, what the kiosk asked the outputs to do, and the last N log lines. */
export const GET: RequestHandler = async (event) => {
	const s = requireStaff(event);
	const d = daemon();
	const want = event.url.searchParams.get('logs');
	let logs: { ts: number; text: string }[] | null = null;
	if (want !== null) {
		const limit = Number(want);
		if (!Number.isInteger(limit) || limit < 1 || limit > 500) return json({ ok: false, err: 'bad_limit' }, { status: 400 });
		const r = d.isConnected ? await d.request({ t: 'logs', limit }) : null;
		logs = r && r.t === 'logs_result' && Array.isArray(r.lines) ? (r.lines as { ts: number; text: string }[]) : null;
	}
	const b = brain();
	return json({
		ok: true,
		...d.snapshot(),
		outputs: { accept: b.accept, cue: b.cue, leds: b.leds, lastBuzz: b.lastBuzz, screens: b.screenCount, staffActive: b.staffActive },
		canClearCredit: canClearCredit(s.role),
		logs
	});
};
