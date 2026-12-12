// Sample products for a fresh kiosk install (seed data). The controller knows nothing about
// products in protocol v2; the kiosk owns the catalog and may import this on first run
// (also served over the WebSocket as `sample_products`).

export interface SampleProduct {
	name: string;
	size: string;
	/** Pesos. */
	price: number;
}

export interface SampleSlot extends SampleProduct {
	slot: number;
	row: number;
	col: number;
	stock: number;
	available: boolean;
}

export const SAMPLE_ROWS = 6;
export const SAMPLE_COLS = 10;
export const SAMPLE_MAX_STOCK = 5;

export const SAMPLE_PRODUCTS: readonly SampleProduct[] = [
	{ name: 'Coke', size: '500mL', price: 50 },
	{ name: 'Sprite', size: '500mL', price: 50 },
	{ name: 'Royal', size: '500mL', price: 50 },
	{ name: 'C2 Apple', size: '500mL', price: 50 },
	{ name: 'Nature Spring', size: '500mL', price: 50 },
	{ name: 'Gatorade', size: '500mL', price: 100 },
	{ name: 'Kopiko 78', size: '240mL', price: 50 },
	{ name: 'Zesto', size: '200mL', price: 50 },
	{ name: 'Piattos', size: '85g', price: 100 },
	{ name: 'Nova', size: '78g', price: 50 },
	{ name: 'Chippy', size: '110g', price: 50 },
	{ name: 'Oishi Prawn', size: '90g', price: 50 },
	{ name: 'Cream-O', size: '10s', price: 50 },
	{ name: 'SkyFlakes', size: '250g', price: 100 },
	{ name: 'Rebisco', size: '10s', price: 50 },
	{ name: 'Hansel', size: '10s', price: 50 },
	{ name: 'Boy Bawang', size: '100g', price: 50 },
	{ name: 'Clover Chips', size: '85g', price: 50 },
	{ name: 'Nissin Cup', size: '60g', price: 100 },
	{ name: 'Lucky Me Cup', size: '70g', price: 100 }
];

/**
 * The 20 products cycled over a 6x10 machine. Deterministic demo stock:
 * slots 5, 18, 31, 44, 57 sold out; slot 37 unavailable.
 */
export function sampleSlots(): SampleSlot[] {
	const out: SampleSlot[] = [];
	for (let row = 1; row <= SAMPLE_ROWS; row++) {
		for (let col = 1; col <= SAMPLE_COLS; col++) {
			const slot = (row - 1) * SAMPLE_COLS + col;
			const p = SAMPLE_PRODUCTS[(slot - 1) % SAMPLE_PRODUCTS.length]!;
			const stock = slot % 13 === 5 ? 0 : 1 + ((slot * 7) % SAMPLE_MAX_STOCK);
			out.push({ slot, row, col, ...p, stock, available: slot !== 37 });
		}
	}
	return out;
}
