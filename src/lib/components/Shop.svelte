<script lang="ts">
	import { kiosk } from '#lib/kiosk.svelte.ts';
	import { live } from '#lib/live.svelte.ts';
	import Header from './Header.svelte';
	import ProductCard from './ProductCard.svelte';
	import CreditBar from './CreditBar.svelte';
	import ScrollArea from './ScrollArea.svelte';
</script>

<div class="flex h-full flex-col">
	<Header />
	<div class="min-h-0 flex-1 p-2 sm:p-3">
		<ScrollArea class="h-full rounded-3xl border border-aqua/25 bg-deep/60" scrollClass="p-3 sm:p-4">
			{#if kiosk.catalog.length === 0}
				<div class="grid h-full place-items-center text-center text-2xl font-semibold text-aqua-light">
					Loading products…
				</div>
			{:else}
				<div>
				{#if live.settings.business.welcome}<p class="welcome mb-3 px-1 font-display text-2xl font-extrabold text-sand">{live.settings.business.welcome}</p>{/if}
				<div class="products grid gap-3 pb-2 sm:gap-4">
					{#each kiosk.catalog as item (item.slot)}
						<ProductCard {item} />
					{/each}
				</div>
				</div>
			{/if}
		</ScrollArea>
	</div>
	<CreditBar />
</div>

<style>
	/* Portrait: 2 columns on 600px, 3 on 800px, 4 on 1080px. Landscape: more. */
	.products {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	@media (min-width: 700px) {
		.products {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	@media (min-width: 1000px) {
		.products {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
	}
	@media (orientation: landscape) and (min-width: 1000px) {
		.products {
			grid-template-columns: repeat(5, minmax(0, 1fr));
		}
	}
	@media (orientation: landscape) and (min-width: 1600px) {
		.products {
			grid-template-columns: repeat(6, minmax(0, 1fr));
		}
	}
	@media (max-height: 760px) {
		.welcome {
			display: none;
		}
	}
</style>
