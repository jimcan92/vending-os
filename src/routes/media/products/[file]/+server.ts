import { error } from '@sveltejs/kit';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RequestHandler } from './$types';
import { PHOTO_FILE, PHOTO_TYPES, photoDir } from '#lib/server/products.ts';

/**
 * Uploaded product photos from <KIOSK_DB dir>/products/. Only names like "12.webp" are served
 * (strict pattern: no path separators, no dots besides the extension), so no path traversal.
 */
export const GET: RequestHandler = async ({ params }) => {
	const m = PHOTO_FILE.exec(params.file);
	if (!m) error(404, 'Not Found');
	let data: Buffer;
	try {
		data = await readFile(join(photoDir(), params.file));
	} catch {
		error(404, 'Not Found');
	}
	return new Response(new Uint8Array(data), {
		headers: {
			'content-type': PHOTO_TYPES[m[2] as keyof typeof PHOTO_TYPES],
			// URLs carry ?v=<updated_at>, so a cached copy is never stale.
			'cache-control': 'public, max-age=31536000, immutable',
			'x-content-type-options': 'nosniff'
		}
	});
};
