import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { allItems } from '#lib/server/products.ts';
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
	// The daemon only knows slots: names and slot codes ("B3") come from the kiosk's products.
	const bySlot = new Map(allItems(d.controllerState?.machine ?? null).map((i) => [i.slot, i]));
	const withCode = (x: unknown) => {
		const o = x as Record<string, unknown>;
		if (typeof o.slot !== 'number') return { ...o, code: null, name: null };
		const it = bySlot.get(o.slot);
		return {
			...o,
			code: it ? `${String.fromCharCode(64 + it.row)}${it.col}` : String(o.slot),
			name: it && it.name !== '' ? it.name : null
		};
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
