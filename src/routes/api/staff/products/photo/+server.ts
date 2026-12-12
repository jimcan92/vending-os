import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { checkOrigin } from '#lib/server/guard.ts';
import { allItems, PHOTO_MAX_BYTES, ProductError, savePhoto, validSlot } from '#lib/server/products.ts';
import { auditEvent } from '#lib/server/staff.ts';
import { canEditCatalog } from '#lib/roles.ts';

/**
 * Owner and admin. POST ?slot=N with the image bytes as the body (image/png, image/webp or
 * image/jpeg). The type is checked by magic bytes, not by the header; at most 2 MB.
 * The staff page re-encodes photos in the browser (smaller WebP) before sending.
 */
export const POST: RequestHandler = async (event) => {
	const bad = checkOrigin(event.request);
	if (bad) return bad;
	const staff = event.locals.staff;
	if (!staff) return json({ ok: false, err: 'not_signed_in' }, { status: 401 });
	if (!canEditCatalog(staff.role)) return json({ ok: false, err: 'not_allowed' }, { status: 403 });

	const slot = Number(event.url.searchParams.get('slot'));
	if (!validSlot(slot)) return json({ ok: false, err: 'bad_slot' }, { status: 400 });
	const type = event.request.headers.get('content-type') ?? '';
	if (!/^image\/(png|webp|jpeg)\s*(;|$)/i.test(type)) {
		return json({ ok: false, err: 'unsupported_media_type' }, { status: 415 });
	}
	const declared = Number(event.request.headers.get('content-length') ?? '0');
	if (declared > PHOTO_MAX_BYTES) return json({ ok: false, err: 'too_large', message: 'Photo: at most 2 MB' }, { status: 413 });

	let bytes: Uint8Array;
	try {
		bytes = new Uint8Array(await event.request.arrayBuffer());
	} catch {
		return json({ ok: false, err: 'bad_body' }, { status: 400 });
	}
	try {
		const file = savePhoto(slot, bytes, staff.staffId);
		auditEvent(event, 'photo_saved', `slot ${slot}: ${file} (${Math.round(bytes.length / 1024)} KB)`);
	} catch (e) {
		if (e instanceof ProductError) return json({ ok: false, err: 'invalid', message: e.message }, { status: 400 });
		throw e;
	}
	return json({ ok: true, items: allItems(daemon().controllerState?.machine ?? null) });
};
