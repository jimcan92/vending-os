// Kiosk settings editable from staff mode. Defaults come from brand.ts and config.ts;
// stored values (kiosk.db `settings` table) override them group by group.
// Colours and the logo are not here: they stay in brand.ts.
import { brand } from './brand';
import { IDLE_MS, RESULT_OK_MS } from './config';

export const BILL_OPTIONS = [20, 50, 100, 200, 500, 1000] as const;

export interface AdSetting {
	src: string;
	enabled: boolean;
}

/** Colours the owner can pick for the RGB light (kept short on purpose). */
export const LIGHT_PALETTE = [
	{ name: 'Aqua', hex: '#00C8D7' },
	{ name: 'Green', hex: '#20D060' },
	{ name: 'Gold', hex: '#FFB000' },
	{ name: 'Coral', hex: '#FF5A4A' },
	{ name: 'White', hex: '#FFFFFF' },
	{ name: 'Blue', hex: '#2E6BFF' },
	{ name: 'Purple', hex: '#9A4DFF' },
	{ name: 'Pink', hex: '#FF4FA3' }
] as const;

export const LIGHT_CUES = ['idle', 'credit', 'vending', 'fault', 'staff'] as const;
export type LightCue = (typeof LIGHT_CUES)[number];

export interface KioskSettings {
	business: { name: string; shortName: string; location: string; welcome: string };
	payments: { acceptedBills: number[]; currency: string };
	screen: { idleSeconds: number; resultSeconds: number; lowStockThreshold: number };
	/** `items`: manifest ads in display order; ads not listed play after them, enabled. */
	ads: { enabled: boolean; items: AdSetting[] };
	/** RGB light colour per cue (from LIGHT_PALETTE), light on/off, and buzzer sounds on/off. */
	lights: { light: boolean; sounds: boolean; colors: Record<LightCue, string> };
}

export type SettingsGroup = keyof KioskSettings;
export const SETTINGS_GROUPS: SettingsGroup[] = ['business', 'payments', 'screen', 'ads', 'lights'];

export function defaultSettings(): KioskSettings {
	return {
		business: {
			name: brand.name,
			shortName: brand.shortName,
			location: brand.location,
			welcome: brand.welcome
		},
		payments: { acceptedBills: [...brand.acceptedBills], currency: brand.currency },
		screen: {
			idleSeconds: Math.round(IDLE_MS / 1000),
			resultSeconds: Math.round(RESULT_OK_MS / 1000),
			lowStockThreshold: 2
		},
		ads: { enabled: true, items: [] },
		lights: {
			light: true,
			sounds: true,
			colors: { idle: '#00C8D7', credit: '#20D060', vending: '#FFB000', fault: '#FF5A4A', staff: '#FFFFFF' }
		}
	};
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function text(v: unknown, field: string, max: number, allowEmpty = false): string {
	if (typeof v !== 'string') throw new SettingsError(`${field}: text expected`);
	const s = v.trim();
	if (!allowEmpty && s === '') throw new SettingsError(`${field}: required`);
	if (s.length > max) throw new SettingsError(`${field}: at most ${max} characters`);
	if (/[\u0000-\u001f]/.test(s)) throw new SettingsError(`${field}: invalid characters`);
	return s;
}

function int(v: unknown, field: string, min: number, max: number): number {
	if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) {
		throw new SettingsError(`${field}: whole number ${min}–${max}`);
	}
	return v as number;
}

export class SettingsError extends Error {}

/** Validate one group's value; throws SettingsError with a user-readable message. */
export function validateGroup<G extends SettingsGroup>(group: G, v: unknown): KioskSettings[G] {
	if (!isObj(v)) throw new SettingsError(`${group}: object expected`);
	switch (group) {
		case 'business':
			return {
				name: text(v.name, 'Display name', 60),
				shortName: text(v.shortName, 'Short name', 30),
				location: text(v.location, 'Location', 80, true),
				welcome: text(v.welcome, 'Welcome text', 120, true)
			} as KioskSettings[G];
		case 'payments': {
			const bills = v.acceptedBills;
			if (!Array.isArray(bills) || bills.length === 0) throw new SettingsError('Accepted bills: pick at least one');
			const set = new Set<number>();
			for (const b of bills) {
				if (!BILL_OPTIONS.includes(b as (typeof BILL_OPTIONS)[number])) throw new SettingsError('Accepted bills: invalid bill');
				set.add(b as number);
			}
			return {
				acceptedBills: [...set].sort((a, b) => a - b),
				currency: text(v.currency, 'Currency symbol', 4)
			} as KioskSettings[G];
		}
		case 'screen':
			return {
				idleSeconds: int(v.idleSeconds, 'Idle seconds', 10, 3600),
				resultSeconds: int(v.resultSeconds, 'Result screen seconds', 2, 60),
				lowStockThreshold: int(v.lowStockThreshold, 'Low stock', 0, 10)
			} as KioskSettings[G];
		case 'ads': {
			if (typeof v.enabled !== 'boolean') throw new SettingsError('Ads: enabled must be true/false');
			if (!Array.isArray(v.items) || v.items.length > 100) throw new SettingsError('Ads: list expected');
			const seen = new Set<string>();
			const items: AdSetting[] = [];
			for (const it of v.items) {
				if (!isObj(it) || typeof it.enabled !== 'boolean') throw new SettingsError('Ads: bad item');
				const src = text(it.src, 'Ad path', 200);
				if (!src.startsWith('/') || src.startsWith('//') || seen.has(src)) throw new SettingsError('Ads: bad path');
				seen.add(src);
				items.push({ src, enabled: it.enabled });
			}
			return { enabled: v.enabled, items } as KioskSettings[G];
		}
		case 'lights': {
			if (typeof v.light !== 'boolean') throw new SettingsError('Light: on/off expected');
			if (typeof v.sounds !== 'boolean') throw new SettingsError('Sounds: on/off expected');
			if (!isObj(v.colors)) throw new SettingsError('Light colours: object expected');
			const allowed = new Set<string>(LIGHT_PALETTE.map((c) => c.hex));
			const colors = {} as Record<LightCue, string>;
			for (const cue of LIGHT_CUES) {
				const c = v.colors[cue];
				if (typeof c !== 'string' || !allowed.has(c.toUpperCase())) throw new SettingsError(`Light colour (${cue}): pick one from the list`);
				colors[cue] = c.toUpperCase();
			}
			return { light: v.light, sounds: v.sounds, colors } as KioskSettings[G];
		}
	}
	throw new SettingsError('unknown group');
}

/** Order and filter a manifest by the ads setting. */
export function applyAdSettings<T extends { src: string }>(manifest: T[], ads: KioskSettings['ads']): T[] {
	if (!ads.enabled) return [];
	const rank = new Map(ads.items.map((a, i) => [a.src, i]));
	const off = new Set(ads.items.filter((a) => !a.enabled).map((a) => a.src));
	return manifest
		.filter((a) => !off.has(a.src))
		.map((a, i) => ({ a, k: rank.get(a.src) ?? ads.items.length + i }))
		.sort((x, y) => x.k - y.k)
		.map((x) => x.a);
}
