import type { PageLoad } from './$types';
import { staffGet } from '#lib/staff-client.ts';

export interface SalesItem {
	slot: number;
	code: string;
	name: string | null;
	qty: number;
	total: number;
}
export interface SalesRow {
	ts: number;
	kind: 'vend' | 'cash';
	slot: number | null;
	code: string | null;
	name: string | null;
	amount: number | null;
	result: 'ok' | 'failed';
	reason: string | null;
	credit_after: number | null;
}
export interface Sales {
	ok: boolean;
	err?: string;
	from: number;
	to: number;
	totals: { cash_in: number; sales: number; vends: number; failed: number };
	items: SalesItem[];
	recent: SalesRow[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
const localDay = (s: string) => {
	const [y, m, d] = s.split('-').map(Number);
	return new Date(y!, m! - 1, d!);
};
const isoDay = (d: Date) =>
	`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const load: PageLoad = async ({ fetch, url }) => {
	const now = new Date();
	let range = url.searchParams.get('range') ?? 'today';
	let from = startOfDay(now);
	let to = endOfDay(now);
	if (range === 'week') {
		// Week starts on Monday.
		from = startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)));
	} else if (range === 'custom') {
		const f = url.searchParams.get('from') ?? '';
		const t = url.searchParams.get('to') ?? '';
		if (DAY.test(f) && DAY.test(t) && localDay(f) <= localDay(t)) {
			from = startOfDay(localDay(f));
			to = endOfDay(localDay(t));
		} else {
			range = 'today';
		}
	} else {
		range = 'today';
	}
	const sales = await staffGet<Sales>(fetch, `/api/staff/sales?from=${from.getTime()}&to=${to.getTime()}`);
	return { range, fromDay: isoDay(from), toDay: isoDay(to), sales };
};
