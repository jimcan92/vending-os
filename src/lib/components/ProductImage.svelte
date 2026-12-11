<script lang="ts">
	import { hueOf, initials } from '#lib/format.ts';
	import type { Item } from '#lib/types.ts';

	let { item, class: klass = '' }: { item: Item; class?: string } = $props();

	// Remember missing photos across remounts so we do not re-request them.
	const missing = (globalThis as { __missingPhotos?: Set<number> }).__missingPhotos ??= new Set();
	let failedSlot = $state<number | null>(null);
	const failed = $derived(failedSlot === item.slot || missing.has(item.slot));
	// Placeholder tiles stay in the teal family; the name only shifts the wave a little.
	const shift = $derived(hueOf(item.name) % 3);
</script>

<div
	class="relative grid place-items-center overflow-hidden bg-linear-160 from-mid to-deep {klass}"
>
	<svg
		class="absolute inset-x-0 bottom-0 h-2/5 w-full"
		viewBox="0 0 120 40"
		preserveAspectRatio="none"
		aria-hidden="true"
	>
		<path
			d="M0 {14 + shift * 3} Q15 {6 + shift * 3} 30 {14 + shift * 3} T60 {14 + shift * 3} T90 {14 + shift * 3} T120 {14 + shift * 3} V40 H0 Z"
			class="fill-aqua/20"
		/>
		<path
			d="M0 {26 - shift * 2} Q20 {19 - shift * 2} 40 {26 - shift * 2} T80 {26 - shift * 2} T120 {26 - shift * 2} V40 H0 Z"
			class="fill-aqua/25"
		/>
	</svg>
	<span class="relative font-display text-[2.2em] font-black tracking-tight text-aqua-light">
		{initials(item.name)}
	</span>
	{#if !failed}
		<img
			src="/products/{item.slot}.webp"
			alt=""
			class="absolute inset-0 h-full w-full object-cover"
			onerror={() => {
				missing.add(item.slot);
				failedSlot = item.slot;
			}}
		/>
	{/if}
</div>
