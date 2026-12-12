<script lang="ts">
	import { peso, slotCode } from '#lib/format.ts';
	import type { Item } from '#lib/types.ts';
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
	let message = $state<string | null>(null);

	const rows = $derived.by(() => {
		const m = new Map<number, Item[]>();
		for (const it of [...items].sort((a, b) => a.row - b.row || a.col - b.col)) m.set(it.row, [...(m.get(it.row) ?? []), it]);
		return [...m.entries()];
	});
	const named = $derived(items.filter((i) => i.name !== '').length);
	const off = $derived(items.filter((i) => i.name !== '' && !i.available).length);

	function saved(next: Item[], text: string) {
		items = next;
		if (text) message = text;
	}
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-4 wide:max-w-[1600px]">
	<div class="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-gold/50 bg-deep/90 p-4">
		<div class="min-w-0 flex-1">
			<p class="font-display text-2xl font-black">Products</p>
			<p class="text-lg text-aqua-light">
				{items.length} slots · {named} with a product · <span class="text-muted">{off} off sale</span>
			</p>
		</div>
		<p class="text-lg {canEdit ? 'text-aqua-light' : 'font-bold text-gold'}">
			{canEdit ? 'Tap a slot to edit it.' : 'View only. Only an owner can change products.'}
		</p>
	</div>

	{#if message}
		<p class="rounded-2xl border-2 border-credit/60 bg-credit/10 p-3 text-xl font-bold text-credit" role="status">{message}</p>
	{/if}

	{#if items.length === 0}
		<p class="rounded-2xl bg-deep/90 p-4 text-xl text-muted">
			No products yet. They are created from the sample list the first time the machine connects.
		</p>
	{:else}
		{#each rows as [row, its] (row)}
			<section class="flex flex-col gap-2">
				<h2 class="font-display text-xl font-black text-gold">Row {String.fromCharCode(64 + row)}</h2>
				<div class="slots grid gap-2">
					{#each its as it (it.slot)}
						<button
							type="button"
							class="flex flex-col overflow-hidden rounded-2xl border-2 bg-deep/90 text-left active:scale-[0.98] {it.name === ''
								? 'border-dashed border-aqua/25'
								: it.available
									? 'border-aqua/35'
									: 'border-aqua/15'}"
							onclick={() => (openSlot = it.slot)}
							aria-label="Slot {slotCode(it)}: {it.name || 'empty'}"
						>
							<div class="relative">
								{#if it.name}
									<ProductImage item={it} class="aspect-[4/3] w-full text-lg {it.available ? '' : 'opacity-40 grayscale'}" />
								{:else}
									<div class="grid aspect-[4/3] w-full place-items-center bg-deepest/60 text-lg font-bold text-muted">Empty</div>
								{/if}
								<span class="absolute left-1.5 top-1.5 rounded-md bg-deepest/90 px-1.5 text-base font-black text-aqua-light">{slotCode(it)}</span>
								{#if it.name && !it.available}
									<span class="absolute right-1.5 top-1.5 rounded-full bg-deepest/90 px-2 text-sm font-black text-muted">OFF</span>
								{/if}
							</div>
							<div class="flex flex-1 flex-col px-2.5 pb-2 pt-1.5">
								<span class="line-clamp-2 min-h-[2.5em] text-lg font-extrabold leading-tight">{it.name || '—'}</span>
								<span class="text-base text-aqua-light">{it.size || ' '}</span>
								<span class="font-display text-xl font-black text-gold">{it.price > 0 ? peso(it.price) : ' '}</span>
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
		<ProductEditor item={open} {items} {canEdit} onclose={() => (openSlot = null)} onsaved={saved} />
	{/key}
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
