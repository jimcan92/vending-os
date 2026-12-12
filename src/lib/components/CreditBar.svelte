<script lang="ts">
	import { kiosk } from '#lib/kiosk.svelte.ts';
	import { live } from '#lib/live.svelte.ts';
	import { billList, peso } from '#lib/format.ts';
	import BillIcon from './BillIcon.svelte';

	// Why the bill slot is off (door open, sold out, …), or null while bills are taken.
	const pause = $derived(kiosk.billPause);
</script>

<footer
	class="bar flex shrink-0 items-center justify-between gap-4 border-t-2 border-aqua/40 bg-deepest/92 px-4 sm:px-6"
>
	<div class="flex min-w-0 items-center gap-3 sm:gap-4">
		<div class="flex shrink-0 -space-x-3">
			{#each live.settings.payments.acceptedBills as bill, i (bill)}
				<BillIcon value={bill} class="h-10 w-auto sm:h-12 drop-shadow {i % 2 ? 'rotate-6' : '-rotate-6'}" />
			{/each}
		</div>
		<div class="min-w-0 leading-tight">
			<div class="font-display text-xl font-extrabold sm:text-2xl {pause ? 'text-gold' : ''}" data-testid="bill-status">
				{pause ? pause.title : `Insert ${billList()} bills`}
			</div>
			<div class="hidden text-lg font-semibold text-aqua-light sm:block">
				{pause ? pause.detail : 'Then tap the item you want'}
			</div>
		</div>
	</div>
	<div
		class="credit shrink-0 rounded-2xl border-2 px-4 py-1.5 text-right leading-none {kiosk.credit > 0
			? 'border-credit/70 bg-credit/10'
			: 'border-aqua/35'}"
	>
		<div class="text-sm font-extrabold uppercase tracking-[0.2em] text-aqua-light">Credit</div>
		<div class="mt-1 font-display text-4xl font-black sm:text-5xl tabular-nums text-credit">
			{peso(kiosk.credit)}
		</div>
	</div>
</footer>

<style>
	.bar {
		height: 7rem;
	}
	@media (max-height: 760px) {
		.bar {
			height: 5.5rem;
		}
	}
</style>
