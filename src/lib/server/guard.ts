import { json } from '@sveltejs/kit';

/**
 * Checks for JSON POST endpoints (SvelteKit's CSRF check only covers form posts):
 * JSON content type, and an Origin whose host matches the Host the request came
 * in on (works for both http://localhost:3003 and the tunnel hostname).
 * Returns the parsed object body, or an error Response.
 */
export async function readJsonPost(request: Request): Promise<Record<string, unknown> | Response> {
	const bad = checkOrigin(request);
	if (bad) return bad;
	const type = request.headers.get('content-type') ?? '';
	if (!/^application\/json\s*(;|$)/i.test(type)) {
		return json({ ok: false, err: 'unsupported_media_type' }, { status: 415 });
	}
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ ok: false, err: 'bad_json' }, { status: 400 });
	}
	if (!body || typeof body !== 'object' || Array.isArray(body)) {
		return json({ ok: false, err: 'bad_body' }, { status: 400 });
	}
	return body as Record<string, unknown>;
}

/** Origin host must equal the Host the request came in on. Returns a 403 Response, or null if fine. */
export function checkOrigin(request: Request): Response | null {
	const origin = request.headers.get('origin');
	const host = request.headers.get('host');
	let originHost: string | null = null;
	try {
		originHost = origin ? new URL(origin).host : null;
	} catch {
		originHost = null;
	}
	if (!originHost || !host || originHost !== host) {
		return json({ ok: false, err: 'forbidden_origin' }, { status: 403 });
	}
	return null;
}
