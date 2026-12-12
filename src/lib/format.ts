import { live } from './live.svelte';
import type { Item } from './types';

export const peso = (n: number) => `${live.settings.payments.currency}${Math.round(n).toLocaleString('en-PH')}`;

/** "₱50 or ₱100" (or "₱20, ₱50 or ₱100"). */
export function billList(bills: readonly number[] = live.settings.payments.acceptedBills): string {
	const parts = bills.map(peso);
	return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} or ${parts.at(-1)}` : (parts[0] ?? '');
}

/** "B3" = row letter + column number. */
export const slotCode = (item: Pick<Item, 'row' | 'col'>) =>
	`${String.fromCharCode(64 + item.row)}${item.col}`;

export function initials(name: string): string {
	const words = name.trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return '?';
	if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
	return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

/** Deterministic hue from a string (FNV-1a). */
export function hueOf(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0) % 360;
}

const REFUSALS: Record<string, string> = {
	no_credit: 'Not enough credit yet. Please insert more bills.',
	sold_out: 'Sorry, this item just sold out.',
	out_of_order: 'Sorry, this item is out of order. Your credit is safe. Please pick another.',
	unavailable: 'Sorry, this item is not available right now.',
	busy: 'The machine is busy. Please try again in a moment.',
	invalid_slot: 'This item cannot be vended. Please pick another.',
	invalid_price: 'This item has no price set. Please pick another.',
	start_failed: 'The motor could not start. Your credit is safe. Please pick another item.',
	not_connected: 'The machine is not ready. Please try again in a moment.',
	timeout: 'The machine did not answer. Please try again.',
	disconnected: 'The machine is not ready. Please try again in a moment.'
};

export const refusalText = (err: string | undefined) =>
	(err && REFUSALS[err]) || 'Something went wrong. Your credit is safe. Please try again.';
