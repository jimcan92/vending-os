<script lang="ts">
	import { onMount } from 'svelte';
	import { kiosk } from '#lib/kiosk.svelte.ts';
	import Attract from '#lib/components/Attract.svelte';
	import Shop from '#lib/components/Shop.svelte';
	import ProductSheet from '#lib/components/ProductSheet.svelte';
	import VendScreen from '#lib/components/VendScreen.svelte';
	import OutOfService from '#lib/components/OutOfService.svelte';
	import BrandBadge from '#lib/components/BrandBadge.svelte';
	import PinPad from '#lib/components/PinPad.svelte';
	import SimPanel from '#lib/components/SimPanel.svelte';
	import { staffEntry } from '#lib/staff-entry.svelte.ts';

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

	{#if kiosk.simulator && kiosk.daemonConnected}
		<SimPanel />
	{/if}

	{#if staffEntry.pad === 'pin'}
		<PinPad
			title="Staff PIN"
			subtitle="Enter your 6-digit PIN"
			locked={staffEntry.locked}
			onsubmit={(pin) => staffEntry.submitPin(pin)}
			oncancel={() => staffEntry.closePad()}
		/>
	{:else if staffEntry.pad === 'nostaff'}
		<div class="fixed inset-0 z-50 grid place-items-center bg-deepest/95 p-6 text-center">
			<div class="flex max-w-xl flex-col items-center gap-6">
				<p class="font-display text-3xl font-black">No staff accounts yet — set one up on the machine.</p>
				<button
					type="button"
					class="h-20 rounded-2xl border-2 border-aqua/40 px-12 text-2xl font-bold text-aqua-light active:bg-mid/50"
					onclick={() => staffEntry.closePad()}>OK</button
				>
			</div>
		</div>
	{/if}

	{#if kiosk.billReturned && kiosk.view !== 'offline'}
		<!-- A bill pushed back while the slot is off (the simulator reports it; a real acceptor
		     just returns the bill). Sits above the credit bar, clear of the product grid. -->
		<div
			class="pointer-events-none fixed inset-x-0 bottom-36 z-40 flex justify-center px-6 [@media(max-height:760px)]:bottom-28"
			role="status"
			aria-live="polite"
			data-testid="bill-returned"
		>
			<div class="rounded-2xl border-2 border-gold/70 bg-deepest/95 px-8 py-4 text-center shadow-2xl">
				<p class="font-display text-3xl font-black text-gold">{kiosk.billReturned.title}</p>
				<p class="mt-1 text-2xl font-bold text-aqua-light">{kiosk.billReturned.detail}</p>
			</div>
		</div>
	{/if}

	{#if staffEntry.hint}
		<div
			class="pointer-events-none fixed inset-x-0 bottom-10 z-50 flex justify-center px-6"
			role="status"
			aria-live="polite"
		>
			<p class="rounded-2xl border border-aqua/30 bg-deepest/95 px-8 py-4 text-2xl font-bold text-aqua-light shadow-2xl">
				{staffEntry.hint}
			</p>
		</div>
	{/if}
</main>
