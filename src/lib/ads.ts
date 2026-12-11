// Ad manifest (static/ads/manifest.json). Each entry has a portrait and/or a landscape source:
//   { "portrait": "/ads/a.svg", "landscape": "/ads/a-landscape.svg", "type": "image", "durationMs": 8000 }
// A single `src` (the older format) still works and is used for both orientations.
// `src` (or else `portrait`, else `landscape`) is the ad's id, which staff Settings use for
// enable/order, so existing settings keep working when a landscape version is added.

export type AdType = 'image' | 'video';
export type Ad = { src: string; portrait?: string; landscape?: string; type: AdType; durationMs?: number };

const path = (v: unknown): string | undefined => (typeof v === 'string' && v.startsWith('/') && !v.startsWith('//') ? v : undefined);

export function parseManifest(list: unknown): Ad[] {
	if (!Array.isArray(list)) return [];
	const out: Ad[] = [];
	for (const a of list) {
		if (!a || typeof a !== 'object') continue;
		const e = a as Record<string, unknown>;
		if (e.type !== 'image' && e.type !== 'video') continue;
		const portrait = path(e.portrait);
		const landscape = path(e.landscape);
		const src = path(e.src) ?? portrait ?? landscape;
		if (!src) continue;
		const durationMs = typeof e.durationMs === 'number' && e.durationMs > 0 ? e.durationMs : undefined;
		out.push({ src, portrait, landscape, type: e.type, durationMs });
	}
	return out;
}

/**
 * The source to show for a screen orientation: the matching version, else the other one (or the
 * bare `src`). The kiosk always fills the screen (object-cover, centred crop), so a wrong-
 * orientation source is cropped rather than letterboxed.
 */
export function adSource(ad: Ad, landscape: boolean): string {
	return (landscape ? (ad.landscape ?? ad.portrait) : (ad.portrait ?? ad.landscape)) ?? ad.src;
}
