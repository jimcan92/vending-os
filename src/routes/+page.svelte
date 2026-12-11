<script lang="ts">
	import { onMount } from 'svelte';
	import { kiosk } from '#lib/kiosk.svelte.ts';
	import Attract from '#lib/components/Attract.svelte';
	import Shop from '#lib/components/Shop.svelte';
	import ProductSheet from '#lib/components/ProductSheet.svelte';
	import VendScreen from '#lib/components/VendScreen.svelte';
	import OutOfService from '#lib/components/OutOfService.svelte';
	import SimPanel from '#lib/components/SimPanel.svelte';
	import BrandBadge from '#lib/components/BrandBadge.svelte';

	let mounted = $state(false);

	onMount(() => {
		mounted = true;
		return kiosk.start();
	});
</script>

<main
	class="reef-bg fixed inset-0 overflow-hidden"
	onpointerdowncapture={() => kiosk.touch()}
	onclickcapture={(e) => {
		// The tap that leaves attract mode must not also press whatever appears under it.
		if (Date.now() - kiosk.wokeAt < 600) {
			e.stopPropagation();
			e.preventDefault();
		}
	}}
>
	{#if !mounted || kiosk.view === 'connecting'}
		<div class="flex h-full flex-col items-center justify-center gap-6">
			<BrandBadge class="size-40" />
			<p class="font-display text-3xl font-extrabold">Connecting…</p>
		</div>
	{:else if kiosk.view === 'offline'}
		<OutOfService />
	{:else if kiosk.view === 'attract'}
		<Attract />
	{:else if kiosk.view === 'vending' || kiosk.view === 'result'}
		<VendScreen />
	{:else}
		<Shop />
		{#if kiosk.view === 'sheet' && kiosk.selected}
			<ProductSheet item={kiosk.selected} />
		{/if}
	{/if}

	{#if mounted && kiosk.simulator && kiosk.daemonConnected}
		<SimPanel />
	{/if}
</main>
