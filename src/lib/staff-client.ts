// Browser/universal-load helpers for the staff pages.
import { redirect } from '@sveltejs/kit';

/** GET a staff API from a load function; no session → back to the customer screen. */
export async function staffGet<T>(fetchFn: typeof fetch, url: string): Promise<T> {
	const res = await fetchFn(url, { cache: 'no-store' });
	if (res.status === 401 || res.status === 404) redirect(303, '/');
	const body = (await res.json().catch(() => null)) as (T & { ok?: boolean; err?: string }) | null;
	if (!body) throw new Error(`${url}: bad response (${res.status})`);
	return body;
}

export type PostResult = { ok: boolean; err?: string; message?: string; [k: string]: unknown };

export async function staffPost(url: string, body: unknown): Promise<PostResult> {
	try {
		const res = await fetch(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		const json = (await res.json().catch(() => null)) as PostResult | null;
		return json ?? { ok: false, err: `http_${res.status}` };
	} catch {
		return { ok: false, err: 'network' };
	}
}

export const fmtTime = (ts: number) =>
	new Date(ts).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
