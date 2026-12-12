<script lang="ts">
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import { slotCode } from '#lib/format.ts';
	import { staffPost } from '#lib/staff-client.ts';
	import type { Item } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// svelte-ignore state_referenced_locally
	let items = $state<Item[]>(data.products.items.filter((i) => i.name !== ''));
	$effect(() => {
		items = data.products.items.filter((i) => i.name !== '');
	});

	let busy = $state(false);
	let message = $state<{ ok: boolean; text: string } | null>(null);
	/** Motor test per slot: running, or its last result. */
	let tests = $state<Record<number, { state: 'running' | 'ok' | 'fail'; text: string }>>({});

	const rows = $derived.by(() => {
		const m = new Map<number, Item[]>();
		for (const it of [...items].sort((a, b) => a.row - b.row || a.col - b.col)) m.set(it.row, [...(m.get(it.row) ?? []), it]);
		return [...m.entries()];
	});
	const soldOut = $derived(items.filter((i) => i.available && i.stock <= 0).length);
	const off = $derived(items.filter((i) => !i.available).length);
	const notFull = $derived(items.filter((i) => i.available && i.stock > 0 && i.stock < i.maxStock).length);
	const missing = $derived(items.reduce((n, i) => n + Math.max(0, i.maxStock - i.stock), 0));

	async function stock(body: Record<string, unknown>, okText?: string) {
		if (busy) return;
		busy = true;
		const r = await staffPost('/api/staff/stock', body);
		busy = false;
		if (r.ok) {
			items = (r.items as Item[]).filter((i) => i.name !== '');
			message = okText ? { ok: true, text: okText } : null;
		} else {
			message = { ok: false, text: r.message ?? `Could not change stock (${r.err}).` };
		}
	}

	async function test(it: Item) {
		if (tests[it.slot]?.state === 'running') return;
		tests[it.slot] = { state: 'running', text: 'Running…' };
		const r = await staffPost('/api/staff/test-motor', { slot: it.slot });
		tests[it.slot] = r.ok
			? { state: 'ok', text: 'Motor OK' }
			: {
					state: 'fail',
					text:
						r.err === 'motor_fault'
							? `Motor fault${r.motor ? ` (${r.motor})` : ''}`
							: r.err === 'busy'
								? 'Busy, try again'
								: `Failed: ${r.err}`
				};
	}
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-4 wide:max-w-[1600px]">
	<div class="rounded-2xl border-2 border-gold/50 bg-deep/90 p-4">
		<div class="flex flex-wrap items-center gap-3">
			<div class="min-w-0 flex-1">
				<p class="font-display text-2xl font-black">Stock</p>
				<p class="text-lg text-aqua-light">
					{items.length} slots · <span class="text-coral-ink">{soldOut} sold out</span> ·
					<span class="text-gold">{notFull} not full</span> · <span class="text-muted">{off} off sale</span>
				</p>
			</div>
			<button
				type="button"
				class="h-16 rounded-2xl bg-credit px-6 text-xl font-black text-deepest disabled:opacity-40"
				disabled={busy || missing === 0}
				onclick={() => stock({ action: 'fill_all' }, 'All slots filled to max.')}
			>
				Fill all {missing > 0 ? `(+${missing})` : ''}
			</button>
		</div>
		<p class="mt-2 text-base text-muted">Change the count after you load or remove items. "Test" turns a motor once without a sale (works with the door open).</p>
	</div>

	{#if message}
		<p class="rounded-2xl border-2 p-3 text-xl font-bold {message.ok ? 'border-credit/60 bg-credit/10 text-credit' : 'border-coral/70 bg-coral/10 text-coral-ink'}" role="status">
			{message.text}
		</p>
	{/if}

	{#if items.length === 0}
		<p class="rounded-2xl bg-deep/90 p-4 text-xl text-muted">No products yet.</p>
	{:else}
		{#each rows as [row, its] (row)}
			{@const letter = String.fromCharCode(64 + row)}
			<section class="flex flex-col gap-2">
				<div class="flex items-center gap-3">
					<h2 class="flex-1 font-display text-xl font-black text-gold">Row {letter}</h2>
					<button
						type="button"
						class="h-14 rounded-xl border-2 border-credit/60 px-5 text-lg font-bold text-credit disabled:opacity-40"
						disabled={busy || its.every((i) => i.stock >= i.maxStock)}
						onclick={() => stock({ action: 'fill_row', row }, `Row ${letter} filled to max.`)}>Fill row {letter}</button
					>
				</div>
				<div class="slots grid gap-2">
					{#each its as it (it.slot)}
						{@const out = it.stock <= 0}
						{@const t = tests[it.slot]}
						<div
							class="flex flex-col gap-1.5 rounded-2xl border-2 bg-deep/90 p-2.5 {out && it.available
								? 'border-coral/70'
								: !it.available
									? 'border-aqua/15'
									: 'border-aqua/30'}"
						>
							<div class="flex items-center justify-between gap-2">
								<span class="rounded-md bg-deepest px-1.5 text-base font-black text-aqua-light">{slotCode(it)}</span>
								{#if out && it.available}
									<span class="rounded-full bg-coral px-2 text-sm font-black text-coral-on">SOLD OUT</span>
								{:else if !it.available}
									<span class="rounded-full bg-deepest px-2 text-sm font-black text-muted">OFF</span>
								{/if}
							</div>
							<span class="line-clamp-1 text-base font-bold leading-tight {it.available ? '' : 'opacity-60'}">{it.name}</span>
							<div class="flex items-center gap-2">
								<div class="h-3 flex-1 overflow-hidden rounded-full bg-deepest">
									<div
										class="h-full rounded-full {it.stock <= 0 ? '' : it.stock < it.maxStock ? 'bg-gold' : 'bg-credit'}"
										style="width: {Math.min(100, (it.stock / it.maxStock) * 100)}%"
									></div>
								</div>
								<span class="text-lg font-black tabular-nums" data-testid="stock-{it.slot}">{it.stock}/{it.maxStock}</span>
							</div>
							<div class="grid grid-cols-3 gap-1">
								<button type="button" class="grid h-12 place-items-center rounded-lg border border-aqua/40 active:bg-mid/50 disabled:opacity-30" aria-label="One less in {slotCode(it)}" disabled={busy || it.stock <= 0} onclick={() => stock({ action: 'add', slot: it.slot, by: -1 })}><Minus class="size-6" /></button>
								<button type="button" class="grid h-12 place-items-center rounded-lg border border-aqua/40 active:bg-mid/50 disabled:opacity-30" aria-label="One more in {slotCode(it)}" disabled={busy || it.stock >= it.maxStock} onclick={() => stock({ action: 'add', slot: it.slot, by: 1 })}><Plus class="size-6" /></button>
								<button type="button" class="h-12 rounded-lg border border-credit/50 text-base font-bold text-credit active:bg-mid/50 disabled:opacity-30" disabled={busy || it.stock >= it.maxStock} onclick={() => stock({ action: 'fill', slot: it.slot })}>Max</button>
							</div>
							<button
								type="button"
								class="h-11 rounded-lg border text-base font-bold disabled:opacity-60 {t?.state === 'ok'
									? 'border-credit/60 text-credit'
									: t?.state === 'fail'
										? 'border-coral/70 text-coral-ink'
										: 'border-aqua/30 text-aqua-light'}"
								disabled={t?.state === 'running'}
								onclick={() => test(it)}
								data-testid="test-{it.slot}"
							>
								{t ? t.text : 'Test motor'}
							</button>
						</div>
					{/each}
				</div>
			</section>
		{/each}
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
			grid-template-columns: repeat(5, minmax(0, 1fr));
		}
	}
	@media (orientation: landscape) and (min-width: 1300px) {
		.slots {
			grid-template-columns: repeat(10, minmax(0, 1fr));
		}
	}
</style>
