import type { PageLoad } from './$types';
import { staffGet } from '#lib/staff-client.ts';
import type { KioskSettings } from '#lib/settings.ts';

type Ad = { src: string; type: string };

export const load: PageLoad = async ({ fetch }) => {
	const r = await staffGet<{ ok: boolean; settings: KioskSettings; canEdit: boolean }>(fetch, '/api/staff/settings');
	let manifest: Ad[] = [];
	try {
		const res = await fetch('/ads/manifest.json', { cache: 'no-cache' });
		const list = (await res.json()) as unknown;
		if (Array.isArray(list)) manifest = list.filter((a): a is Ad => !!a && typeof a.src === 'string');
	} catch {
		/* no manifest: no ads to list */
	}
	return { settings: r.settings, canEdit: r.canEdit, manifest };
};
