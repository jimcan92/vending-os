import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { motorTests } from '#lib/server/motor-tests.ts';
import { allItems, validSlot } from '#lib/server/products.ts';
import { clientIp } from '#lib/server/staff.ts';
import { staffPost } from '#lib/server/staff-api.ts';

/**
 * {slot} → run that motor once without a sale (owner and staff; allowed with the door open).
 * Waits for the result, records the slot's health, takes one off the stock if it passed (an item
 * dropped) and audits it (see motor-tests.ts). Reply: MotorTestResult + `items` (every slot).
 * Refused with `job_running` during a Test row / Test all run, `busy` during another test.
 */
export const POST: RequestHandler = async (event) => {
	const r = await staffPost(event);
	if (r instanceof Response) return r;
	const slot = r.body.slot;
	if (!validSlot(slot)) return json({ ok: false, err: 'bad_slot' }, { status: 400 });
	const res = await motorTests().testSingle(slot, { staffId: r.staff.staffId, name: r.staff.name, ip: clientIp(event) });
	return json({ ...res, items: allItems(daemon().controllerState?.machine ?? null) });
};
