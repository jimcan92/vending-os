<script lang="ts">
	import { portal } from '#lib/portal.ts';
	import { peso, slotCode } from '#lib/format.ts';
	import { canEditCatalog, whoMay } from '#lib/roles.ts';
	import type { Item } from '#lib/types.ts';
	import { staffPost } from '#lib/staff-client.ts';
	import { toast, toastError } from '#lib/toast.svelte.ts';
	import ProductImage from '#lib/components/ProductImage.svelte';
	import ProductEditor from '#lib/components/ProductEditor.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// svelte-ignore state_referenced_locally
	let items = $state<Item[]>(data.products.items);
	$effect(() => {
		items = data.products.items;
	});
	const canEdit = $derived(data.products.canEdit);
	let openSlot = $state<number | null>(null);
	const open = $derived(items.find((i) => i.slot === openSlot) ?? null);
	let busy = $state(false);
	let askFillAll = $state(false);

	const rows = $derived.by(() => {
		const m = new Map<number, Item[]>();
		for (const it of [...items].sort((a, b) => a.row - b.row || a.col - b.col)) m.set(it.row, [...(m.get(it.row) ?? []), it]);
		return [...m.entries()];
	});
	const forSale = (i: Item) => i.name !== '' && i.available;
	/** For-sale slots below max: what a fill changes. */
	const toFill = (its: Item[]) => its.filter((i) => forSale(i) && i.stock < i.maxStock);
	const named = $derived(items.filter((i) => i.name !== '').length);
	const off = $derived(items.filter((i) => i.name !== '' && !i.available).length);
	const soldOut = $derived(items.filter((i) => forSale(i) && i.stock <= 0).length);
	const broken = $derived(items.filter((i) => i.outOfOrder).length);
	const fillAllCount = $derived(toFill(items).length);
	const rowLetter = (row: number) => String.fromCharCode(64 + row);

	async function stock(body: Record<string, unknown>): Promise<{ slot: number; from: number }[] | null> {
		if (busy) return null;
		busy = true;
		const r = await staffPost('/api/staff/stock', body);
		busy = false;
		if (!r.ok) {
			toastError(r.message ?? `Could not change stock (${r.err}).`);
			return null;
		}
		items = r.items as Item[];
		return (r.changed as { slot: number; from: number }[] | undefined) ?? [];
	}

	async function fillRow(row: number) {
		const changed = await stock({ action: 'fill_row', row });
		if (!changed) return;
		const letter = rowLetter(row);
		if (changed.length === 0) return toast(`Row ${letter} is already full`);
		toast(`Row ${letter} filled`, {
			action: {
				label: 'Undo',
				run: async () => {
					const undone = await stock({ action: 'restore', stocks: changed.map((c) => ({ slot: c.slot, stock: c.from })) });
					if (undone) toast(`Row ${letter} restored`);
				}
			}
		});
	}

	async function fillAll() {
		askFillAll = false;
		const changed = await stock({ action: 'fill_all' });
		if (changed) toast(changed.length ? `Filled ${changed.length} slot${changed.length === 1 ? '' : 's'} to max` : 'All slots are already full');
	}
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-4 wide:max-w-[1600px]">
	<div class="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-gold/50 bg-deep/90 p-4">
		<div class="min-w-0 flex-1">
			<p class="font-display text-2xl font-black">Products</p>
			<p class="text-lg text-aqua-light">
				{items.length} slots · {named} with a product · <span class="text-coral-ink">{soldOut} sold out</span> ·
				<span class="text-muted">{off} off sale</span>{#if broken}{' '}·
					<a href="/staff/machine?tab=motors" class="font-bold text-coral-ink underline" data-sveltekit-replacestate>{broken} out of order</a>{/if}
			</p>
			<p class="text-base {canEdit ? 'text-muted' : 'font-bold text-gold'}">
				{canEdit ? 'Tap a slot to edit it or change its stock.' : `Tap a slot to change its stock. ${whoMay(canEditCatalog)} can change products.`}
			</p>
		</div>
		<button
			type="button"
			class="h-16 rounded-2xl bg-credit px-6 text-xl font-black text-deepest disabled:opacity-40"
			disabled={busy || fillAllCount === 0}
			onclick={() => (askFillAll = true)}
			data-testid="fill-all">Fill all{fillAllCount > 0 ? ` (${fillAllCount})` : ''}</button
		>
	</div>

	{#if items.length === 0}
		<p class="rounded-2xl bg-deep/90 p-4 text-xl text-muted">
			No products yet. They are created from the sample list the first time the machine connects.
		</p>
	{:else}
		{#each rows as [row, its] (row)}
			{@const letter = rowLetter(row)}
			<section class="flex flex-col gap-2">
				<div class="flex items-center gap-3">
					<h2 class="flex-1 font-display text-xl font-black text-gold">Row {letter}</h2>
					<button
						type="button"
						class="h-14 rounded-xl border-2 border-credit/60 bg-deep/80 px-5 text-lg font-bold text-credit active:bg-mid/50 disabled:opacity-40"
						disabled={busy || toFill(its).length === 0}
						onclick={() => fillRow(row)}
						data-testid="fill-row-{letter}">Fill row {letter}</button
					>
				</div>
				<div class="slots grid gap-2">
					{#each its as it (it.slot)}
						{@const out = forSale(it) && it.stock <= 0}
						<button
							type="button"
							class="flex flex-col overflow-hidden rounded-2xl border-2 bg-deep/90 text-left active:scale-[0.98] {it.outOfOrder
								? 'border-coral ring-2 ring-coral/50'
								: it.name === ''
								? 'border-dashed border-aqua/25'
								: out
									? 'border-coral/80'
									: it.available
										? 'border-aqua/35'
										: 'border-aqua/15'}"
							onclick={() => (openSlot = it.slot)}
							aria-label="Slot {slotCode(it)}: {it.name || 'empty'}{it.name ? `, stock ${it.stock} of ${it.maxStock}` : ''}{it.outOfOrder ? ', out of order' : ''}"
						>
							<div class="relative">
								{#if it.name}
									<ProductImage item={it} class="aspect-[4/3] w-full text-lg {it.available ? (out ? 'opacity-60' : '') : 'opacity-40 grayscale'}" />
								{:else}
									<div class="grid aspect-[4/3] w-full place-items-center bg-deepest/60 text-lg font-bold text-muted">Empty</div>
								{/if}
								<span class="absolute left-1.5 top-1.5 rounded-md bg-deepest/90 px-1.5 text-base font-black text-aqua-light">{slotCode(it)}</span>
								{#if it.outOfOrder}
									<span
										class="absolute inset-x-1.5 bottom-1.5 truncate rounded-md bg-coral px-1.5 text-center text-sm font-black text-coral-on"
										title={it.health?.reason ?? ''}
										data-testid="fault-{it.slot}">FAULT{it.health?.reason ? ` · ${it.health.reason}` : ''}</span
									>
								{/if}
								{#if it.name && !it.available}
									<span class="absolute right-1.5 top-1.5 rounded-full bg-deepest/90 px-2 text-sm font-black text-muted">OFF</span>
								{:else if out}
									<span class="absolute right-1.5 top-1.5 rounded-full bg-coral px-2 text-sm font-black text-coral-on">EMPTY</span>
								{/if}
							</div>
							<div class="flex flex-1 flex-col px-2.5 pb-2 pt-1.5">
								<span class="line-clamp-2 min-h-[2.5em] text-lg font-extrabold leading-tight">{it.name || '—'}</span>
								<span class="text-base text-aqua-light">{it.size || ' '}</span>
								<div class="flex items-baseline justify-between gap-1">
									<span class="font-display text-xl font-black text-gold">{it.price > 0 ? peso(it.price) : ' '}</span>
									{#if it.name}
										<span
											class="rounded-md px-1.5 text-lg font-black tabular-nums {!it.available
												? 'text-muted'
												: out
													? 'bg-coral text-coral-on'
													: it.stock < it.maxStock
														? 'text-gold'
														: 'text-credit'}"
											data-testid="stock-{it.slot}">{it.stock}/{it.maxStock}</span
										>
									{/if}
								</div>
							</div>
						</button>
					{/each}
				</div>
			</section>
		{/each}
	{/if}
</div>

{#if open}
	{#key open.slot}
		<ProductEditor item={open} {items} {canEdit} onclose={() => (openSlot = null)} onsaved={(next) => (items = next)} onnav={(slot) => (openSlot = slot)} />
	{/key}
{/if}

{#if askFillAll}
	<div {@attach portal} class="fixed inset-0 z-50 grid place-items-center bg-deepest/85 p-6" role="alertdialog" aria-modal="true" aria-label="Fill all slots?">
		<div class="flex w-full max-w-lg flex-col gap-5 rounded-3xl border-2 border-gold/70 bg-deep p-8 text-center">
			<p class="font-display text-4xl font-black">Fill {fillAllCount} slot{fillAllCount === 1 ? '' : 's'} to max?</p>
			<p class="text-xl text-aqua-light">Only for-sale slots. Load the items first.</p>
			<div class="grid grid-cols-2 gap-3">
				<button type="button" class="h-16 rounded-2xl border-2 border-aqua/50 bg-deepest text-xl font-bold text-aqua-light" onclick={() => (askFillAll = false)}>Cancel</button>
				<button type="button" class="h-16 rounded-2xl bg-credit text-xl font-black text-deepest" onclick={fillAll} data-testid="fill-all-confirm">Fill</button>
			</div>
		</div>
	</div>
{/if}

<style>
	.slots {
		grid-template-columns: repeat(5, minmax(0, 1fr));
	}
	@media (orientation: landscape) and (min-width: 1300px) {
		.slots {
			grid-template-columns: repeat(10, minmax(0, 1fr));
		}
	}
	@media (max-width: 700px) {
		.slots {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
</style>
