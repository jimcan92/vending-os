<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import { fade, fly } from 'svelte/transition';
	import { kiosk } from '#lib/kiosk.svelte.ts';
	import { peso, refusalText, slotCode } from '#lib/format.ts';
	import type { Item } from '#lib/types.ts';
	import ProductImage from './ProductImage.svelte';

	let { item }: { item: Item } = $props();

	const canBuy = $derived(item.available && item.stock > 0);
	const missing = $derived(Math.max(0, item.price - kiosk.credit));
	const progress = $derived(item.price > 0 ? Math.min(1, kiosk.credit / item.price) : 0);
	const ready = $derived(canBuy && missing === 0);
</script>

<div class="fixed inset-0 z-20 flex items-end justify-center bg-deepest/70" transition:fade={{ duration: 150 }}>
	<button type="button" class="absolute inset-0" aria-label="Close" onclick={() => kiosk.closeSheet()}></button>
	<div
		role="dialog"
		aria-modal="true"
		aria-labelledby="sheet-title"
		class="relative z-10 flex max-h-[92%] w-full max-w-4xl flex-col gap-5 overflow-y-auto rounded-t-[2rem] border-2 border-b-0 border-aqua/50 bg-deep p-6 shadow-2xl shadow-deepest lg:p-8"
		transition:fly={{ y: 300, duration: 220 }}
	>
		<div class="mx-auto -mt-2 h-1.5 w-16 shrink-0 rounded-full bg-aqua/40" aria-hidden="true"></div>
		<button
			type="button"
			class="absolute right-4 top-4 grid size-16 place-items-center rounded-full border border-aqua/30 bg-deepest/60 text-aqua-light active:bg-mid"
			aria-label="Close"
			disabled={kiosk.vendPending}
			onclick={() => kiosk.closeSheet()}
		>
			<X class="size-8" />
		</button>

		<div class="flex items-center gap-5 pr-16">
			<ProductImage {item} class="size-32 shrink-0 rounded-3xl border-2 border-aqua/40 text-2xl lg:size-40" />
			<div class="min-w-0">
				<h2 id="sheet-title" class="font-display text-3xl font-black leading-tight lg:text-4xl">{item.name}</h2>
				<p class="mt-1 text-xl font-semibold text-aqua-light">
					{item.size} <span class="text-muted">· Slot {slotCode(item)}</span>
				</p>
				<p class="mt-2 font-display text-5xl font-black text-gold lg:text-6xl">{peso(item.price)}</p>
			</div>
		</div>

		{#if !canBuy}
			<p class="rounded-2xl border-2 border-coral/70 bg-coral/10 p-4 text-xl font-bold text-coral-ink">
				{item.available ? 'Sorry, this item just sold out.' : 'Sorry, this item is not available right now.'}
			</p>
		{:else}
			<div class="flex flex-col gap-3">
				<div class="flex items-baseline justify-between gap-4 text-2xl">
					{#if ready}
						<span class="font-display font-extrabold text-credit">Ready! Tap Vend.</span>
					{:else}
						<span class="font-display font-extrabold">Insert {peso(missing)} more</span>
					{/if}
					<span class="font-semibold tabular-nums text-aqua-light">{peso(kiosk.credit)} / {peso(item.price)}</span>
				</div>
				<div class="h-5 overflow-hidden rounded-full border border-aqua/30 bg-deepest">
					<div
						class="h-full rounded-full bg-linear-to-r from-aqua to-credit transition-[width] duration-300"
						style="width: {progress * 100}%"
					></div>
				</div>
			</div>
		{/if}

		{#if kiosk.vendError}
			<p class="rounded-2xl border-2 border-coral/70 bg-coral/10 p-4 text-xl font-bold text-coral-ink" role="alert">
				{refusalText(kiosk.vendError)}
			</p>
		{/if}

		<div class="flex gap-4">
			<button
				type="button"
				class="h-20 flex-1 rounded-2xl border-2 border-aqua/40 text-2xl font-bold text-aqua-light active:bg-mid/50 disabled:opacity-40"
				disabled={kiosk.vendPending}
				onclick={() => kiosk.closeSheet()}
			>
				Cancel
			</button>
			<button
				type="button"
				class="flex h-20 flex-[2] items-center justify-center gap-3 rounded-2xl bg-credit font-display text-3xl font-black text-deepest shadow-lg shadow-deepest/50 active:brightness-90 disabled:bg-deepest/70 disabled:text-muted disabled:shadow-none"
				disabled={!ready || kiosk.vendPending}
				onclick={() => kiosk.vend()}
			>
				{#if kiosk.vendPending}
					<LoaderCircle class="size-8 animate-spin" /> Starting…
				{:else}
					Vend
				{/if}
			</button>
		</div>
	</div>
</div>
