import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { allItems, copyProduct, ProductError, removePhoto, saveProduct, validateProduct, validSlot } from '#lib/server/products.ts';
import { auditEvent } from '#lib/server/staff.ts';
import { requireStaff, staffPost } from '#lib/server/staff-api.ts';
import { canEditCatalog } from '#lib/roles.ts';

const machine = () => daemon().controllerState?.machine ?? null;

/** GET → every slot (blank ones too) in shop order, for the Products page. */
export const GET: RequestHandler = (event) => {
	const s = requireStaff(event);
	const m = machine();
	return json({ ok: true, items: allItems(m), cols: m?.cols ?? 10, canEdit: canEditCatalog(s.role) });
};

/**
 * Owner and admin.
 * {action:"save", slot, product:{name,size,price,enabled,maxStock,stock?}}
 * {action:"copy", from, to:[slots]}   (name, size, price, enabled, max stock, photo)
 * {action:"remove_photo", slot}
 */
export const POST: RequestHandler = async (event) => {
	const r = await staffPost(event, canEditCatalog);
	if (r instanceof Response) return r;
	const { body, staff } = r;
	try {
		switch (body.action) {
			case 'save': {
				if (!validSlot(body.slot)) return json({ ok: false, err: 'bad_slot' }, { status: 400 });
				const what = saveProduct(body.slot, validateProduct(body.product), staff.staffId);
				auditEvent(event, 'product_saved', what);
				break;
			}
			case 'copy': {
				const to = body.to;
				if (!validSlot(body.from) || !Array.isArray(to) || to.length === 0 || to.length > 999 || !to.every(validSlot)) {
					return json({ ok: false, err: 'bad_slots' }, { status: 400 });
				}
				const done = copyProduct(body.from, [...new Set(to as number[])], staff.staffId);
				auditEvent(event, 'product_copied', `slot ${body.from} → ${done.length ? done.join(', ') : 'none'}`);
				break;
			}
			case 'remove_photo': {
				if (!validSlot(body.slot)) return json({ ok: false, err: 'bad_slot' }, { status: 400 });
				if (removePhoto(body.slot, staff.staffId)) auditEvent(event, 'photo_removed', `slot ${body.slot}`);
				break;
			}
			default:
				return json({ ok: false, err: 'bad_action' }, { status: 400 });
		}
	} catch (e) {
		if (e instanceof ProductError) return json({ ok: false, err: 'invalid', message: e.message }, { status: 400 });
		throw e;
	}
	return json({ ok: true, items: allItems(machine()) });
};
