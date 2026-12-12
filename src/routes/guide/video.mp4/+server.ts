import { error } from '@sveltejs/kit';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { KIOSK_DB } from '$app/env/private';
import type { RequestHandler } from './$types';

/**
 * The video guide, from <KIOSK_DB dir>/guide/guide.mp4 (not in git). Supports Range requests so
 * browsers can seek; ?download=1 asks the browser to save it instead of playing it.
 */
const file = () => resolve(dirname(KIOSK_DB === ':memory:' ? './data/x' : KIOSK_DB), 'guide', 'guide.mp4');

export const GET: RequestHandler = async ({ request, url }) => {
	const path = file();
	let size: number;
	try {
		size = (await stat(path)).size;
	} catch {
		error(404, 'Not Found');
	}
	const headers: Record<string, string> = {
		'content-type': 'video/mp4',
		'accept-ranges': 'bytes',
		'cache-control': 'public, max-age=3600',
		'x-content-type-options': 'nosniff'
	};
	if (url.searchParams.has('download')) {
		headers['content-disposition'] = 'attachment; filename="vending-machine-guide.mp4"';
	}

	const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
	let start = 0;
	let end = size - 1;
	let status = 200;
	if (range && (range[1] || range[2])) {
		if (range[1]) {
			start = Number(range[1]);
			if (range[2]) end = Math.min(Number(range[2]), size - 1);
		} else {
			start = Math.max(0, size - Number(range[2]));
		}
		if (start > end || start >= size) {
			return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
		}
		status = 206;
		headers['content-range'] = `bytes ${start}-${end}/${size}`;
	}
	headers['content-length'] = String(end - start + 1);
	const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream;
	return new Response(body, { status, headers });
};
