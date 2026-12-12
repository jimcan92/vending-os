import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { motorTests } from '#lib/server/motor-tests.ts';
import { allItems } from '#lib/server/products.ts';
import { clientIp } from '#lib/server/staff.ts';
import { requireStaff, staffPost } from '#lib/server/staff-api.ts';
import type { MotorsInfo } from '#lib/types.ts';

const DEFAULT_ROWS = 6;
const DEFAULT_COLS = 10;

function layout() {
	const m = daemon().controllerState?.machine ?? null;
	const items = allItems(m);
	const cols = m?.cols && m.cols > 0 ? m.cols : DEFAULT_COLS;
	const rows = m?.rows && m.rows > 0 ? m.rows : Math.max(DEFAULT_ROWS, ...items.map((i) => i.row));
	/** Every motor the machine has (by slot number), not only slots with a product. */
	const slots = m?.slots && m.slots > 0 ? m.slots : items.length;
	return { m, items, rows, cols, slots };
}

function info(): MotorsInfo {
	const { items, rows, cols } = layout();
	const t = motorTests();
	return { ok: true, items, rows, cols, job: t.job, testing: t.testing };
}

/** GET → every slot with its motor health, the machine layout, and the current / last test run. */
export const GET: RequestHandler = (event) => {
	requireStaff(event);
	return json(info());
};

/**
 * Owner and staff.
 * {action:"run", scope:"all"}          test every motor 1..slots in order
 * {action:"run", scope:"row", row}     test one row's motors
 * {action:"stop"}                      stop the run after the motor turning now
 */
export const POST: RequestHandler = async (event) => {
	const r = await staffPost(event);
	if (r instanceof Response) return r;
	const { body, staff } = r;
	const t = motorTests();
	switch (body.action) {
		case 'run': {
			const { rows, cols, slots } = layout();
			let list: number[];
			let row: number | null = null;
			if (body.scope === 'all') {
				list = Array.from({ length: slots }, (_, i) => i + 1);
			} else if (body.scope === 'row') {
				if (!Number.isInteger(body.row) || (body.row as number) < 1 || (body.row as number) > rows) {
					return json({ ok: false, err: 'bad_row' }, { status: 400 });
				}
				row = body.row as number;
				const first = (row - 1) * cols + 1;
				list = Array.from({ length: cols }, (_, i) => first + i).filter((s) => s <= slots);
			} else {
				return json({ ok: false, err: 'bad_scope' }, { status: 400 });
			}
			const res = t.start(body.scope, row, list, { staffId: staff.staffId, name: staff.name, ip: clientIp(event) });
			if ('err' in res) return json({ ok: false, err: res.err }, { status: 409 });
			return json(info());
		}
		case 'stop':
			t.stop();
			return json(info());
		default:
			return json({ ok: false, err: 'bad_action' }, { status: 400 });
	}
};
