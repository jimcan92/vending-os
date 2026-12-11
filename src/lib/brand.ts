// Everything client-specific lives here (plus the files in static/brand/ and static/ads/).
// A new client changes this file and those folders, nothing else.

export const brand = {
	name: 'Pescadores Seaview Suites',
	shortName: 'Pescadores',
	location: 'Basdiot, Moalboal, Cebu',
	/** Shown on a white rounded badge, so a colourful logo on a white background is fine. */
	logo: '/brand/logo.webp',
	/** Full-screen illustration behind every screen (no text in it). */
	background: '/brand/reef.svg',
	/** Bills the acceptor takes. Drives the credit bar text and the simulator buttons. */
	acceptedBills: [50, 100],
	currency: '₱',
	welcome: 'Welcome! Tap an item to buy.',
	/** Attract-mode playlist: [{src, type: "image"|"video", durationMs?}]. */
	ads: '/ads/manifest.json',
	/**
	 * Palette ("Moalboal reef"). Text pairs checked for WCAG AA on the translucent cards
	 * (deep over aqua at 90%): white 10.1, gold 5.7, aquaLight 6.7, credit 6.5, muted 5.4,
	 * coralInk 4.9. Coral itself is only used for borders, icons and as a badge background
	 * (with coralOn text, 4.95).
	 */
	colors: {
		deepest: '#06222F',
		deep: '#0A3B52',
		mid: '#12708C',
		aqua: '#37B5CE',
		aquaLight: '#8FE0E8',
		sand: '#F4E3C6',
		gold: '#FFB44A',
		coral: '#E4572E',
		/** Coral text on the teals. */
		coralInk: '#FF9A7E',
		/** Text on a coral background. */
		coralOn: '#2A0C02',
		/** Credit amount and the Vend button. */
		credit: '#5EE89A',
		/** Secondary text on the teals. */
		muted: '#9FC3CF'
	}
} as const;

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** `:root` rule with the palette and background as --brand-* variables (used by app.css). */
export const brandCss = `:root{${Object.entries(brand.colors)
	.map(([k, v]) => `--brand-${kebab(k)}:${v};`)
	.join('')}--brand-background:url("${brand.background}");}`;
