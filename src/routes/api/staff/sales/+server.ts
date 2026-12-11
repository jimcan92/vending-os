import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { requireStaff } from '#lib/server/staff-api.ts';

/** GET ?from=<epoch ms>&to=<epoch ms> → the daemon's sales summary. */
export const GET: RequestHandler = async (event) => {
	requireStaff(event);
	const from = Number(event.url.searchParams.get('from'));
	const to = Number(event.url.searchParams.get('to'));
	if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from > to) {
		return json({ ok: false, err: 'bad_range' }, { status: 400 });
	}
	const d = daemon();
	if (!d.isConnected) return json({ ok: false, err: 'not_connected' }, { status: 503 });
	const r = await d.request({ t: 'sales', from, to });
	if (!r) return json({ ok: false, err: 'timeout' }, { status: 504 });
	if (r.t !== 'sales_result') return json({ ok: false, err: String(r.err ?? 'bad_reply') }, { status: 502 });
	// Slot codes ("B3") from the current catalog.
	const codes = new Map(
		(d.snapshot().state?.catalog ?? []).map((i) => [i.slot, `${String.fromCharCode(64 + i.row)}${i.col}`])
	);
	const withCode = (x: unknown) => {
		const o = x as Record<string, unknown>;
		return { ...o, code: typeof o.slot === 'number' ? (codes.get(o.slot) ?? String(o.slot)) : null };
	};
	return json({
		ok: true,
		from,
		to,
		totals: r.totals,
		items: (r.items as unknown[]).map(withCode),
		recent: (r.recent as unknown[]).map(withCode)
	});
};
