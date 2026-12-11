import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { staffPost } from '#lib/server/staff-api.ts';

/** Keeps the session alive while staff are touching the screen (hooks already refreshed it). */
export const POST: RequestHandler = async (event) => {
	const r = await staffPost(event);
	if (r instanceof Response) return r;
	return json({ ok: true });
};
