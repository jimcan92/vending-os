<script lang="ts">
	import { goto } from '$app/navigation';
	import { peso } from '#lib/format.ts';
	import { fmtTime } from '#lib/staff-client.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const s = $derived(data.sales);
	// svelte-ignore state_referenced_locally
	let from = $state(data.fromDay);
	// svelte-ignore state_referenced_locally
	let to = $state(data.toDay);
	$effect(() => {
		from = data.fromDay;
		to = data.toDay;
	});

	const tabs = [
		{ id: 'today', label: 'Today' },
		{ id: 'week', label: 'This week' },
		{ id: 'custom', label: 'Custom' }
	];
	let showCustom = $state(false);

	function pick(id: string) {
		if (id === 'custom') {
			showCustom = true;
			return;
		}
		showCustom = false;
		void goto(`/staff?range=${id}`, { replaceState: true });
	}

	function applyCustom() {
		if (!from || !to || from > to) return;
		void goto(`/staff?range=custom&from=${from}&to=${to}`, { replaceState: true });
	}
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-4 wide:max-w-[1600px]">
	<div class="flex flex-wrap items-center gap-2">
		{#each tabs as t (t.id)}
			<button
				type="button"
				class="h-16 flex-1 rounded-2xl border-2 px-4 text-xl font-bold {(showCustom ? 'custom' : data.range) === t.id
					? 'border-gold bg-gold text-deepest'
					: 'border-aqua/40 bg-deep text-aqua-light'}"
				onclick={() => pick(t.id)}>{t.label}</button
			>
		{/each}
	</div>

	{#if showCustom}
		<div class="flex flex-wrap items-end gap-3 rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
			<label class="flex flex-1 flex-col gap-1 text-lg text-aqua-light">
				From
				<input type="date" bind:value={from} class="h-16 rounded-xl border-2 border-aqua/40 bg-deepest px-3 text-xl text-white" />
			</label>
			<label class="flex flex-1 flex-col gap-1 text-lg text-aqua-light">
				To
				<input type="date" bind:value={to} class="h-16 rounded-xl border-2 border-aqua/40 bg-deepest px-3 text-xl text-white" />
			</label>
			<button
				type="button"
				class="h-16 rounded-2xl bg-credit px-8 text-xl font-black text-deepest disabled:opacity-40"
				disabled={!from || !to || from > to}
				onclick={applyCustom}>Show</button
			>
		</div>
	{/if}

	<p class="text-lg text-muted">
		{data.fromDay === data.toDay ? data.fromDay : `${data.fromDay} → ${data.toDay}`}
	</p>

	{#if !s.ok}
		<p class="rounded-2xl border-2 border-coral/70 bg-coral/10 p-4 text-xl font-bold text-coral-ink">
			Sales are not available right now ({s.err}). Try again in a moment; if it keeps happening, contact your installer.
		</p>
	{:else}
		<div class="grid grid-cols-2 gap-3 lg:grid-cols-4 wide:grid-cols-4">
			{#each [
				{ label: 'Cash in', value: peso(s.totals.cash_in), cls: 'text-credit' },
				{ label: 'Sales', value: peso(s.totals.sales), cls: 'text-gold' },
				{ label: 'Vends', value: String(s.totals.vends), cls: 'text-white' },
				{ label: 'Failed', value: String(s.totals.failed), cls: s.totals.failed ? 'text-coral-ink' : 'text-white' }
			] as card (card.label)}
				<div class="rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
					<div class="text-base font-extrabold uppercase tracking-widest text-aqua-light">{card.label}</div>
					<div class="mt-1 font-display text-4xl font-black tabular-nums {card.cls}">{card.value}</div>
				</div>
			{/each}
		</div>

		<!-- Side by side on wide screens. -->
		<div class="grid gap-4 wide:grid-cols-2 wide:items-start">
		<section class="min-w-0 rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
			<h2 class="mb-2 font-display text-2xl font-black">Per item</h2>
			{#if s.items.length === 0}
				<p class="text-lg text-muted">No sales in this period.</p>
			{:else}
				<table class="w-full text-lg">
					<thead class="text-left text-base uppercase tracking-wider text-aqua-light">
						<tr><th class="py-2">Item</th><th>Slot</th><th class="text-right">Qty</th><th class="text-right">Total</th></tr>
					</thead>
					<tbody>
						{#each s.items as it (it.slot)}
							<tr class="border-t border-aqua/15">
								<td class="py-2 font-bold">{it.name ?? `Slot ${it.slot}`}</td>
								<td class="text-muted">{it.code}</td>
								<td class="text-right tabular-nums">{it.qty}</td>
								<td class="text-right font-bold tabular-nums text-gold">{peso(it.total)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
		</section>

		<section class="min-w-0 rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
			<h2 class="mb-2 font-display text-2xl font-black">Last {s.recent.length} transactions</h2>
			{#if s.recent.length === 0}
				<p class="text-lg text-muted">Nothing yet.</p>
			{:else}
				<ul class="flex flex-col">
					{#each s.recent as r, i (i)}
						<li class="flex items-center gap-3 border-t border-aqua/15 py-2 text-lg first:border-t-0">
							<span class="w-36 shrink-0 text-base text-muted tabular-nums">{fmtTime(r.ts)}</span>
							{#if r.kind === 'cash'}
								<span class="flex-1 font-bold text-credit">Bill inserted</span>
								<span class="font-bold tabular-nums text-credit">+{peso(r.amount ?? 0)}</span>
							{:else if r.result === 'ok'}
								<span class="min-w-0 flex-1 truncate font-bold">{r.name ?? 'Slot'} <span class="text-muted">{r.code}</span></span>
								<span class="font-bold tabular-nums text-gold">{peso(r.amount ?? 0)}</span>
							{:else}
								<span class="min-w-0 flex-1 truncate font-bold text-coral-ink">
									Failed: {r.name ?? 'Slot'} <span class="text-muted">{r.code}</span>
								</span>
								<span class="max-w-[40%] truncate text-base text-muted">{r.reason}</span>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</section>
		</div>
	{/if}
</div>
