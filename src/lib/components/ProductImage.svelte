<script lang="ts">
	import { hueOf, initials } from '#lib/format.ts';
	import type { Item } from '#lib/types.ts';

	let { item, class: klass = '' }: { item: Item; class?: string } = $props();

	// Product photo: the uploaded one (item.image), else the sample picture in
	// static/products/<slot>.png or .webp, else the initials placeholder. Remember what is
	// missing across remounts so we do not re-request it.
	const candidates = $derived([
		...(item.image ? [item.image] : []),
		`/products/${item.slot}.png`,
		`/products/${item.slot}.webp`
	]);
	const key = $derived(candidates.join('|'));
	const tried = ((globalThis as { __photoTry?: Map<string, number> }).__photoTry ??= new Map());
	let attempt = $state<{ key: string; i: number } | null>(null);
	const index = $derived(attempt?.key === key ? attempt.i : (tried.get(key) ?? 0));
	const src = $derived(index < candidates.length ? candidates[index] : null);
	function failed() {
		const next = index + 1;
		tried.set(key, next);
		attempt = { key, i: next };
	}
	// Placeholder tiles stay in the teal family; the name only shifts the wave a little.
	const shift = $derived(hueOf(item.name) % 3);
</script>

<div class="relative grid place-items-center overflow-hidden bg-linear-160 from-mid to-deep {klass}">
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
	{#if src}
		<!-- Tilted, top fully visible with space above it; the bottom may run off the tile. -->
		<img {src} alt="" class="product" onerror={failed} />
	{:else}
		<span class="relative font-display text-[2.2em] font-black tracking-tight text-aqua-light">
			{initials(item.name)}
		</span>
	{/if}
</div>

<style>
	.product {
		position: absolute;
		left: 50%;
		top: 11%;
		height: 118%;
		width: auto;
		max-width: none;
		translate: -50% 0;
		rotate: -10deg;
		transform-origin: 50% 0;
		filter: drop-shadow(0 0.4em 0.5em rgb(0 0 0 / 0.35));
	}
</style>
