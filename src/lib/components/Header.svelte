<script lang="ts">
	import { onMount } from 'svelte';
	import { brand } from '#lib/brand.ts';
	import BrandBadge from './BrandBadge.svelte';

	let now = $state(new Date());
	onMount(() => {
		const t = setInterval(() => (now = new Date()), 1000);
		return () => clearInterval(t);
	});
	const time = $derived(now.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }));
</script>

<header class="header flex shrink-0 items-center gap-4 border-b-2 border-aqua/30 bg-deep/85 px-4 sm:px-6">
	<BrandBadge class="size-20 shrink-0 [@media(max-height:760px)]:size-15" />
	<div class="min-w-0 flex-1 leading-tight">
		<div class="truncate font-display text-xl font-black tracking-tight sm:text-2xl lg:text-3xl">{brand.name}</div>
		<div class="truncate text-lg font-semibold text-aqua-light">{brand.location}</div>
	</div>
	<time class="shrink-0 font-display text-3xl font-extrabold tabular-nums">{time}</time>
</header>

<style>
	.header {
		height: 6.5rem;
	}
	/* Short landscape screens (1024x600): keep the header compact. */
	@media (max-height: 760px) {
		.header {
			height: 4.75rem;
		}
	}
</style>
