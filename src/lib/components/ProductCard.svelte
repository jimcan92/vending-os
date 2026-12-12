<script lang="ts">
	import { kiosk } from '#lib/kiosk.svelte.ts';
	import { live } from '#lib/live.svelte.ts';
	import { peso, slotCode } from '#lib/format.ts';
	import type { Item } from '#lib/types.ts';
	import ProductImage from './ProductImage.svelte';

	let { item }: { item: Item } = $props();

	/** Motor fault: not tappable until staff test the slot again. Shown before sold out. */
	const broken = $derived(item.available && item.outOfOrder);
	const soldOut = $derived(item.available && !item.outOfOrder && item.stock <= 0);
	const disabled = $derived(!item.available || item.outOfOrder || item.stock <= 0);
	const affordable = $derived(!disabled && kiosk.credit > 0 && kiosk.credit >= item.price);
</script>

<button
	type="button"
	{disabled}
	onclick={() => kiosk.openItem(item)}
	class="relative flex flex-col overflow-hidden rounded-3xl border-2 bg-deep/90 text-left shadow-lg shadow-deepest/40 transition-transform active:scale-[0.97] disabled:cursor-not-allowed
		{affordable ? 'border-aqua ring-4 ring-aqua/60' : 'border-aqua/35'}"
	aria-label="{item.name} {item.size}, {peso(item.price)}{disabled ? (broken ? ', out of order' : soldOut ? ', sold out' : ', unavailable') : ''}"
>
	<div class="relative">
		<ProductImage {item} class="card-photo w-full text-xl {disabled ? 'opacity-35 grayscale' : ''}" />
		{#if !disabled && item.stock <= live.settings.screen.lowStockThreshold}
			<span class="absolute right-2 top-2 rounded-full bg-gold px-3 py-0.5 text-base font-extrabold text-deepest shadow">
				{item.stock} left
			</span>
		{/if}
		{#if disabled}
			<span class="absolute inset-0 grid place-items-center">
				{#if broken}
					<span class="rounded-full border-2 border-coral bg-deepest/95 px-4 py-1 text-lg font-black tracking-wide text-coral-ink shadow" data-testid="out-of-order">OUT OF ORDER</span>
				{:else if soldOut}
					<span class="rounded-full bg-coral px-4 py-1 text-lg font-black tracking-wide text-coral-on shadow">SOLD OUT</span>
				{:else}
					<span class="rounded-full bg-deepest/90 px-4 py-1 text-lg font-black tracking-wide text-muted">UNAVAILABLE</span>
				{/if}
			</span>
		{/if}
	</div>
	<div class="flex flex-1 flex-col gap-0.5 px-3 pb-2.5 pt-2 {disabled ? 'opacity-60' : ''}">
		<span class="line-clamp-2 text-lg font-extrabold leading-tight">{item.name}</span>
		<span class="text-base font-semibold text-aqua-light">{item.size}</span>
		<span class="mt-auto flex items-end justify-between gap-2 pt-1">
			<span class="font-display text-3xl font-black leading-none text-gold">{peso(item.price)}</span>
			<span class="rounded-md bg-deepest/70 px-1.5 py-0.5 text-sm font-bold text-muted">{slotCode(item)}</span>
		</span>
	</div>
</button>

<style>
	:global(.card-photo) {
		aspect-ratio: 4 / 3;
	}
	@media (orientation: landscape) and (max-height: 760px) {
		:global(.card-photo) {
			aspect-ratio: 16 / 10;
		}
	}
</style>
