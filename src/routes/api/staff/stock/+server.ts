import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { allItems, fillToMax, getProduct, ProductError, restoreStock, setStock, validSlot } from '#lib/server/products.ts';
import { auditEvent } from '#lib/server/staff.ts';
import { staffPost } from '#lib/server/staff-api.ts';

/**
 * Refill (owner and staff).
 * {action:"set", slot, stock} · {action:"add", slot, by: -1|1} · {action:"fill", slot}
 * {action:"fill_all"} · {action:"fill_row", row}   (for-sale slots only; reply has
 *   `changed: [{slot, from}]`, the stock before, for Undo)
 * {action:"restore", stocks:[{slot, stock}]}   (undo a fill; each clamped to 0..max)
 */
export const POST: RequestHandler = async (event) => {
	const r = await staffPost(event);
	if (r instanceof Response) return r;
	const { body, staff } = r;
	const m = daemon().controllerState?.machine ?? null;
	const cols = m?.cols ?? 10;
	let changed: { slot: number; from: number }[] | undefined;
	try {
		switch (body.action) {
			case 'set':
			case 'add':
			case 'fill': {
				if (!validSlot(body.slot)) return json({ ok: false, err: 'bad_slot' }, { status: 400 });
				const p = getProduct(body.slot);
				if (!p) return json({ ok: false, err: 'bad_slot' }, { status: 400 });
				let want: number;
				if (body.action === 'fill') want = p.max_stock;
				else if (body.action === 'add') {
					if (body.by !== 1 && body.by !== -1) return json({ ok: false, err: 'bad_by' }, { status: 400 });
					want = p.stock + body.by;
				} else {
					if (!Number.isInteger(body.stock)) return json({ ok: false, err: 'bad_stock' }, { status: 400 });
					want = body.stock as number;
				}
				const ch = setStock(body.slot, want, staff.staffId);
				if (ch) auditEvent(event, 'stock_set', `slot ${body.slot}: ${ch[0]} → ${ch[1]}`);
				break;
			}
			case 'fill_all': {
				changed = fillToMax(staff.staffId);
				auditEvent(event, 'stock_fill_all', `${changed.length} slots filled`);
				break;
			}
			case 'fill_row': {
				const row = body.row;
				if (!Number.isInteger(row) || (row as number) < 1 || (row as number) > 99) {
					return json({ ok: false, err: 'bad_row' }, { status: 400 });
				}
				changed = fillToMax(staff.staffId, { row: row as number, cols });
				auditEvent(event, 'stock_fill_row', `row ${String.fromCharCode(64 + (row as number))}: ${changed.length} slots filled`);
				break;
			}
			case 'restore': {
				const list = body.stocks;
				if (
					!Array.isArray(list) ||
					list.length === 0 ||
					list.length > 999 ||
					!list.every((x) => x && typeof x === 'object' && validSlot(x.slot) && Number.isInteger(x.stock) && x.stock >= 0)
				) {
					return json({ ok: false, err: 'bad_stocks' }, { status: 400 });
				}
				const done = restoreStock(list as { slot: number; stock: number }[], staff.staffId);
				if (done.length) auditEvent(event, 'stock_restored', done.map((x) => `slot ${x.slot}: ${x.from} → ${x.to}`).join(', '));
				break;
			}
			default:
				return json({ ok: false, err: 'bad_action' }, { status: 400 });
		}
	} catch (e) {
		if (e instanceof ProductError) return json({ ok: false, err: 'invalid', message: e.message }, { status: 400 });
		throw e;
	}
	return json({ ok: true, items: allItems(m), ...(changed ? { changed } : {}) });
};
