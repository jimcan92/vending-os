// Products, prices and stock (host protocol v2: the kiosk owns them; the controller only runs
// motors and guards the credit). Stored in kiosk.db `products`, one row per slot.
// Uploaded photos live in <KIOSK_DB dir>/products/<slot>.<ext>, served by /media/products/[file].
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { KIOSK_DB } from '$app/env/private';
import type { Item, Machine } from '#lib/types.ts';
import { db } from './staff';

export const MAX_PRICE = 10_000;
export const MAX_STOCK_LIMIT = 20;
export const DEFAULT_MAX_STOCK = 5;
export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_COLS = 10;

export interface ProductRow {
	slot: number;
	name: string;
	size: string;
	price: number;
	enabled: number;
	stock: number;
	max_stock: number;
	image: string | null;
	updated_at: number;
	updated_by: number | null;
}

export interface SampleItem {
	slot: number;
	name: string;
	size: string;
	price: number;
	stock: number;
	available: boolean;
}

export class ProductError extends Error {}

// ---------- change listeners (SSE pushes the new catalog to the customer screens) ----------

type Listener = () => void;
const g = globalThis as typeof globalThis & { __productListeners?: Set<Listener> };
const listeners = (g.__productListeners ??= new Set());

export function onProducts(fn: Listener): () => void {
	listeners.add(fn);
	return () => listeners.delete(fn);
}

export function notifyProducts(): void {
	for (const fn of listeners) {
		try {
			fn();
		} catch (e) {
			console.error('[products] listener error:', (e as Error).message);
		}
	}
}

// ---------- reads ----------

export function listProducts(): ProductRow[] {
	return db().prepare('SELECT * FROM products ORDER BY slot').all() as unknown as ProductRow[];
}

export function getProduct(slot: number): ProductRow | null {
	return (db().prepare('SELECT * FROM products WHERE slot = ?').get(slot) as unknown as ProductRow | undefined) ?? null;
}

export function productCount(): number {
	const r = db().prepare('SELECT COUNT(*) AS n FROM products').get() as { n: number };
	return Number(r.n);
}

/** Enabled, named, priced and in stock: a customer can buy it. */
export const sellable = (p: ProductRow) => p.enabled === 1 && p.name !== '' && p.price >= 1 && p.stock > 0;

export function hasSellable(): boolean {
	const r = db()
		.prepare("SELECT COUNT(*) AS n FROM products WHERE enabled = 1 AND name <> '' AND price >= 1 AND stock > 0")
		.get() as { n: number };
	return Number(r.n) > 0;
}

export const photoUrl = (p: Pick<ProductRow, 'image' | 'updated_at'>) =>
	p.image ? `/media/products/${p.image}?v=${p.updated_at}` : null;

export function toItem(p: ProductRow, cols: number): Item {
	return {
		slot: p.slot,
		row: Math.floor((p.slot - 1) / cols) + 1,
		col: ((p.slot - 1) % cols) + 1,
		name: p.name,
		size: p.size,
		price: p.price,
		stock: p.stock,
		maxStock: p.max_stock,
		available: p.enabled === 1,
		image: photoUrl(p)
	};
}

/** Every slot (blank ones too), in shop order. */
export function allItems(machine: Machine | null): Item[] {
	const cols = machine?.cols && machine.cols > 0 ? machine.cols : DEFAULT_COLS;
	return listProducts().map((p) => toItem(p, cols));
}

/** The customer catalog: named slots only. */
export function shopCatalog(machine: Machine | null): Item[] {
	return allItems(machine).filter((i) => i.name !== '');
}

// ---------- seed (first run) ----------

/**
 * Fill an EMPTY table from the daemon's sample products. Never overwrites: if any row exists,
 * nothing is written. Returns the number of rows inserted.
 */
export function seedIfEmpty(items: SampleItem[]): number {
	const d = db();
	d.exec('BEGIN IMMEDIATE');
	try {
		if (productCount() > 0) {
			d.exec('COMMIT');
			return 0;
		}
		const now = Date.now();
		const ins = d.prepare(
			'INSERT INTO products (slot, name, size, price, enabled, stock, max_stock, image, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL)'
		);
		let n = 0;
		for (const it of items) {
			if (!Number.isInteger(it.slot) || it.slot < 1 || it.slot > 999) continue;
			const price = Number.isInteger(it.price) && it.price >= 0 && it.price <= MAX_PRICE ? it.price : 0;
			const stock = Math.max(0, Math.min(DEFAULT_MAX_STOCK, Math.trunc(Number(it.stock) || 0)));
			ins.run(it.slot, String(it.name ?? '').slice(0, 40), String(it.size ?? '').slice(0, 20), price, it.available ? 1 : 0, stock, DEFAULT_MAX_STOCK, now);
			n++;
		}
		d.exec('COMMIT');
		return n;
	} catch (e) {
		d.exec('ROLLBACK');
		throw e;
	}
}

/** Blank, disabled rows for slots the machine has but the table lacks (never touches existing rows). */
export function ensureSlots(slots: number): number {
	if (!Number.isInteger(slots) || slots < 1 || slots > 999 || productCount() === 0) return 0;
	const now = Date.now();
	const ins = db().prepare(
		"INSERT OR IGNORE INTO products (slot, name, size, price, enabled, stock, max_stock, updated_at) VALUES (?, '', '', 0, 0, 0, ?, ?)"
	);
	let n = 0;
	for (let s = 1; s <= slots; s++) n += Number(ins.run(s, DEFAULT_MAX_STOCK, now).changes);
	return n;
}

// ---------- edits (callers audit) ----------

export interface ProductInput {
	name: string;
	size: string;
	price: number;
	enabled: boolean;
	maxStock: number;
}

function text(v: unknown, field: string, min: number, max: number): string {
	if (typeof v !== 'string') throw new ProductError(`${field}: text expected`);
	const s = v.trim();
	if (s.length < min) throw new ProductError(`${field}: required`);
	if (s.length > max) throw new ProductError(`${field}: at most ${max} characters`);
	if (/[\u0000-\u001f]/.test(s)) throw new ProductError(`${field}: invalid characters`);
	return s;
}

export function validateProduct(v: unknown): ProductInput {
	if (!v || typeof v !== 'object') throw new ProductError('Product: object expected');
	const o = v as Record<string, unknown>;
	const price = o.price;
	if (!Number.isInteger(price) || (price as number) < 1 || (price as number) > MAX_PRICE) {
		throw new ProductError(`Price: whole number 1–${MAX_PRICE}`);
	}
	const maxStock = o.maxStock;
	if (!Number.isInteger(maxStock) || (maxStock as number) < 1 || (maxStock as number) > MAX_STOCK_LIMIT) {
		throw new ProductError(`Max stock: whole number 1–${MAX_STOCK_LIMIT}`);
	}
	if (typeof o.enabled !== 'boolean') throw new ProductError('Enabled: on/off expected');
	return {
		name: text(o.name, 'Name', 1, 40),
		size: text(o.size, 'Size', 0, 20),
		price: price as number,
		enabled: o.enabled,
		maxStock: maxStock as number
	};
}

export const validSlot = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 999;

function requireRow(slot: number): ProductRow {
	const p = getProduct(slot);
	if (!p) throw new ProductError(`Slot ${slot} does not exist`);
	return p;
}

/** Save one slot. Stock is clamped to the new max. Returns a short "what changed" for the audit log. */
export function saveProduct(slot: number, input: ProductInput, staffId: number | null): string {
	const old = requireRow(slot);
	const stock = Math.min(old.stock, input.maxStock);
	db()
		.prepare('UPDATE products SET name = ?, size = ?, price = ?, enabled = ?, max_stock = ?, stock = ?, updated_at = ?, updated_by = ? WHERE slot = ?')
		.run(input.name, input.size, input.price, input.enabled ? 1 : 0, input.maxStock, stock, Date.now(), staffId, slot);
	const changes: string[] = [];
	if (old.name !== input.name) changes.push(`name "${old.name}" → "${input.name}"`);
	if (old.size !== input.size) changes.push(`size "${old.size}" → "${input.size}"`);
	if (old.price !== input.price) changes.push(`price ${old.price} → ${input.price}`);
	if ((old.enabled === 1) !== input.enabled) changes.push(input.enabled ? 'enabled' : 'disabled');
	if (old.max_stock !== input.maxStock) changes.push(`max ${old.max_stock} → ${input.maxStock}`);
	if (stock !== old.stock) changes.push(`stock ${old.stock} → ${stock}`);
	notifyProducts();
	return `slot ${slot}: ${changes.length ? changes.join(', ') : 'no change'}`;
}

/** Copy name, size, price, enabled, max stock and photo of `from` to `targets` (stock stays). */
export function copyProduct(from: number, targets: number[], staffId: number | null): number[] {
	const src = requireRow(from);
	const done: number[] = [];
	const d = db();
	const now = Date.now();
	d.exec('BEGIN IMMEDIATE');
	try {
		for (const t of targets) {
			if (t === from) continue;
			const old = getProduct(t);
			if (!old) continue;
			let image: string | null = null;
			if (src.image) {
				const ext = src.image.split('.').pop()!;
				image = `${t}.${ext}`;
			}
			d.prepare(
				'UPDATE products SET name = ?, size = ?, price = ?, enabled = ?, max_stock = ?, stock = MIN(stock, ?), image = ?, updated_at = ?, updated_by = ? WHERE slot = ?'
			).run(src.name, src.size, src.price, src.enabled, src.max_stock, src.max_stock, image, now, staffId, t);
			done.push(t);
		}
		d.exec('COMMIT');
	} catch (e) {
		d.exec('ROLLBACK');
		throw e;
	}
	// Files after the commit: copy the photo, or drop the target's old one.
	for (const t of done) {
		removePhotoFiles(t);
		if (src.image) copyFileSync(join(photoDir(), src.image), join(photoDir(), `${t}.${src.image.split('.').pop()}`));
	}
	notifyProducts();
	return done;
}

/** Set stock (clamped to 0..max). Returns [old, new], or null if unchanged. */
export function setStock(slot: number, stock: number, staffId: number | null): [number, number] | null {
	const p = requireRow(slot);
	const n = Math.max(0, Math.min(p.max_stock, Math.trunc(stock)));
	if (n === p.stock) return null;
	db().prepare('UPDATE products SET stock = ?, updated_at = ?, updated_by = ? WHERE slot = ?').run(n, Date.now(), staffId, slot);
	notifyProducts();
	return [p.stock, n];
}

/** Fill every named slot (or one shop row) to its max. Returns the slots changed. */
export function fillToMax(staffId: number | null, row: { row: number; cols: number } | null = null): number[] {
	const rows = listProducts().filter(
		(p) =>
			p.name !== '' &&
			p.stock < p.max_stock &&
			(!row || Math.floor((p.slot - 1) / row.cols) + 1 === row.row)
	);
	if (rows.length === 0) return [];
	const st = db().prepare('UPDATE products SET stock = max_stock, updated_at = ?, updated_by = ? WHERE slot = ?');
	const now = Date.now();
	for (const p of rows) st.run(now, staffId, p.slot);
	notifyProducts();
	return rows.map((p) => p.slot);
}

/** One item left the machine (vend_ok / recovered ok). */
export function decrementStock(slot: number): void {
	const r = db().prepare('UPDATE products SET stock = stock - 1 WHERE slot = ? AND stock > 0').run(slot);
	if (Number(r.changes) > 0) notifyProducts();
}

// ---------- photos ----------

export function photoDir(): string {
	const dir = resolve(dirname(KIOSK_DB === ':memory:' ? './data/x' : KIOSK_DB), 'products');
	mkdirSync(dir, { recursive: true });
	return dir;
}

export const PHOTO_FILE = /^([1-9]\d{0,2})\.(png|webp|jpg)$/;
export const PHOTO_TYPES = { png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg' } as const;

/** Image type by magic bytes, or null. */
export function sniffImage(b: Uint8Array): keyof typeof PHOTO_TYPES | null {
	if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'png';
	if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
	if (
		b.length >= 12 &&
		String.fromCharCode(b[0]!, b[1]!, b[2]!, b[3]!) === 'RIFF' &&
		String.fromCharCode(b[8]!, b[9]!, b[10]!, b[11]!) === 'WEBP'
	)
		return 'webp';
	return null;
}

function removePhotoFiles(slot: number): void {
	for (const ext of Object.keys(PHOTO_TYPES)) rmSync(join(photoDir(), `${slot}.${ext}`), { force: true });
}

/** Store a validated photo for a slot; returns the stored file name. */
export function savePhoto(slot: number, bytes: Uint8Array, staffId: number | null): string {
	requireRow(slot);
	if (bytes.length === 0 || bytes.length > PHOTO_MAX_BYTES) throw new ProductError('Photo: at most 2 MB');
	const ext = sniffImage(bytes);
	if (!ext) throw new ProductError('Photo: PNG, WebP or JPEG only');
	const file = `${slot}.${ext}`;
	removePhotoFiles(slot);
	writeFileSync(join(photoDir(), file), bytes);
	db().prepare('UPDATE products SET image = ?, updated_at = ?, updated_by = ? WHERE slot = ?').run(file, Date.now(), staffId, slot);
	notifyProducts();
	return file;
}

export function removePhoto(slot: number, staffId: number | null): boolean {
	const p = requireRow(slot);
	if (!p.image) return false;
	removePhotoFiles(slot);
	db().prepare('UPDATE products SET image = NULL, updated_at = ?, updated_by = ? WHERE slot = ?').run(Date.now(), staffId, slot);
	notifyProducts();
	return true;
}
