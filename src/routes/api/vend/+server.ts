import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { readJsonPost } from '#lib/server/guard.ts';
import { getProduct, MAX_PRICE, validSlot } from '#lib/server/products.ts';

/**
 * {slot} → vend. The browser only names the slot: the price comes from kiosk.db, and sold-out,
 * disabled, blank or unknown slots are refused here (the controller only checks the money).
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await readJsonPost(request);
	if (body instanceof Response) return body;

	const slot = body.slot;
	if (!validSlot(slot)) return json({ ok: false, err: 'bad_slot' }, { status: 400 });
	const p = getProduct(slot);
	if (!p || p.name === '') return json({ ok: false, err: 'invalid_slot' }, { status: 404 });
	if (p.enabled !== 1) return json({ ok: false, err: 'unavailable' }, { status: 409 });
	if (p.stock <= 0) return json({ ok: false, err: 'sold_out' }, { status: 409 });
	if (!Number.isInteger(p.price) || p.price < 1 || p.price > MAX_PRICE) {
		return json({ ok: false, err: 'invalid_price' }, { status: 409 });
	}

	const d = daemon();
	if (!d.isConnected) return json({ ok: false, err: 'not_connected' }, { status: 503 });

	const reply = await d.request({ t: 'vend', slot, price: p.price });
	if (!reply) return json({ ok: false, err: 'timeout' }, { status: 504 });
	if (reply.t !== 'vend_result') {
		return json({ ok: false, err: String(reply.err ?? 'bad_reply') }, { status: 502 });
	}
	return json(reply.ok === true ? { ok: true } : { ok: false, err: String(reply.err ?? 'refused') });
};
