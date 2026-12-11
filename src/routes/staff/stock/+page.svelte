<script lang="ts">
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import { invalidateAll } from '$app/navigation';
	import { slotCode } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const state = $derived(data.machine.state);
	const max = $derived(state?.machine?.max_stock ?? 5);
	const items = $derived([...(state?.catalog ?? [])].sort((a, b) => a.row - b.row || a.col - b.col));
	const soldOut = $derived(items.filter((i) => i.available && i.stock <= 0).length);
	const unavailable = $derived(items.filter((i) => !i.available).length);
	const low = $derived(items.filter((i) => i.available && i.stock > 0 && i.stock < max).length);
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-4 wide:max-w-[1600px]">
	<div class="rounded-2xl border-2 border-gold/50 bg-deep/90 p-4">
		<div class="flex flex-wrap items-center gap-3">
			<div class="min-w-0 flex-1">
				<p class="font-display text-2xl font-black">Stock <span class="text-muted">(read-only)</span></p>
				<p class="text-lg text-gold">Needs controller firmware update (set_stock)</p>
			</div>
			<button type="button" class="h-16 rounded-2xl border-2 border-aqua/30 px-5 text-xl font-bold text-muted" disabled>
				Fill all
			</button>
			<button
				type="button"
				class="h-16 rounded-2xl border-2 border-aqua/50 px-5 text-xl font-bold text-aqua-light active:bg-mid/50"
				onclick={() => invalidateAll()}>Refresh</button
			>
		</div>
		<p class="mt-2 text-lg text-aqua-light">
			{items.length} slots · <span class="text-coral-ink">{soldOut} sold out</span> ·
			<span class="text-gold">{low} not full</span> · <span class="text-muted">{unavailable} unavailable</span>
		</p>
	</div>

	{#if !state || items.length === 0}
		<p class="rounded-2xl bg-deep/90 p-4 text-xl text-muted">No catalog from the controller right now.</p>
	{:else}
		<div class="slots grid gap-2">
			{#each items as it (it.slot)}
				{@const out = it.available && it.stock <= 0}
				<div
					class="flex flex-col gap-1 rounded-2xl border-2 bg-deep/90 p-2.5 {out
						? 'border-coral/70'
						: !it.available
							? 'border-aqua/15 opacity-70'
							: 'border-aqua/30'}"
				>
					<div class="flex items-center justify-between gap-2">
						<span class="rounded-md bg-deepest px-1.5 text-base font-black text-aqua-light">{slotCode(it)}</span>
						{#if out}
							<span class="rounded-full bg-coral px-2 text-sm font-black text-coral-on">SOLD OUT</span>
						{:else if !it.available}
							<span class="rounded-full bg-deepest px-2 text-sm font-black text-muted">UNAVAILABLE</span>
						{/if}
					</div>
					<span class="line-clamp-2 min-h-[2.5em] text-base font-bold leading-tight">{it.name || '—'}</span>
					<div class="flex items-center gap-2">
						<div class="h-3 flex-1 overflow-hidden rounded-full bg-deepest">
							<div
								class="h-full rounded-full {it.stock <= 0 ? '' : it.stock < max ? 'bg-gold' : 'bg-credit'}"
								style="width: {Math.min(100, (it.stock / max) * 100)}%"
							></div>
						</div>
						<span class="text-lg font-black tabular-nums">{it.stock}/{max}</span>
					</div>
					<div class="grid grid-cols-3 gap-1" aria-label="Refill (needs firmware update)">
						<button type="button" disabled class="grid h-11 place-items-center rounded-lg border border-aqua/20 text-muted" aria-label="Minus one"><Minus class="size-5" /></button>
						<button type="button" disabled class="grid h-11 place-items-center rounded-lg border border-aqua/20 text-muted" aria-label="Plus one"><Plus class="size-5" /></button>
						<button type="button" disabled class="h-11 rounded-lg border border-aqua/20 text-sm font-bold text-muted">Max</button>
					</div>
				</div>
			{/each}
		</div>
	{/if}
</div>

<style>
	.slots {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	@media (min-width: 700px) {
		.slots {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	@media (min-width: 1000px) {
		.slots {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
	}
	@media (orientation: landscape) and (min-width: 1000px) {
		.slots {
			grid-template-columns: repeat(5, minmax(0, 1fr));
		}
	}
	@media (orientation: landscape) and (min-width: 1300px) {
		.slots {
			grid-template-columns: repeat(6, minmax(0, 1fr));
		}
	}
	@media (orientation: landscape) and (min-width: 1600px) {
		.slots {
			grid-template-columns: repeat(8, minmax(0, 1fr));
		}
	}
</style>
