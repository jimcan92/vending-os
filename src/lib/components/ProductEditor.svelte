<!--
	Staff: edit one slot's product (owner/admin), or view it (staff). Name, size, price (keypad and
	quick bill buttons), on/off, photo; copy the saved product to other slots. Stock section
	(everyone): stock count, max stock (owner/admin), test the motor.
	Prev/Next (‹ › or a horizontal swipe) walk the slots in order; changes are saved first.
	The photo is only sent on Save / Prev / Next. The parent remounts this per slot ({#key}).
-->
<script lang="ts">
	import { portal } from '#lib/portal.ts';
	import X from '@lucide/svelte/icons/x';
	import Delete from '@lucide/svelte/icons/delete';
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import ImageUp from '@lucide/svelte/icons/image-up';
	import Copy from '@lucide/svelte/icons/copy';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { live } from '#lib/live.svelte.ts';
	import { peso, slotCode } from '#lib/format.ts';
	import { canEditCatalog, whoMay } from '#lib/roles.ts';
	import { fmtTime, staffPost, type PostResult } from '#lib/staff-client.ts';
	import { liftToasts, toast, toastError } from '#lib/toast.svelte.ts';
	import { PHOTO_ACCEPT, preparePhoto, uploadPhoto } from '#lib/photo.ts';
	import type { Item, MotorTestResult } from '#lib/types.ts';
	import ProductImage from './ProductImage.svelte';
	import ScrollArea from './ScrollArea.svelte';

	let {
		item,
		items,
		canEdit,
		onclose,
		onsaved,
		onnav
	}: {
		item: Item;
		items: Item[];
		canEdit: boolean;
		onclose: () => void;
		/** New catalog after a save or copy (the editor shows its own toast). */
		onsaved: (items: Item[]) => void;
		/** Show another slot in the editor. */
		onnav: (slot: number) => void;
	} = $props();

	const MAX_PRICE = 10_000;
	const MAX_STOCK = 20;

	// svelte-ignore state_referenced_locally
	const start = { name: item.name, size: item.size, price: item.price, enabled: item.available, maxStock: item.maxStock, stock: item.stock };
	/** What is saved; the form differs from it when there are unsaved changes. */
	let base = $state({ ...start });
	let form = $state({ ...start });
	let priceText = $state(start.price > 0 ? String(start.price) : '');
	/** Photo picked but not saved yet (preview URL + bytes), or "remove". */
	let photo = $state<{ blob: Blob; url: string } | 'remove' | null>(null);
	let picking = $state(false);
	let saving = $state(false);
	let error = $state<string | null>(null);
	let askDiscard = $state(false);
	let copyOpen = $state(false);
	let copyTo = $state<Set<number>>(new Set());
	let fileInput = $state<HTMLInputElement | null>(null);
	let test = $state<{ state: 'running' | 'ok' | 'fail'; text: string } | null>(null);
	let destroyed = false;

	$effect(() => {
		form.price = priceText === '' ? 0 : Number(priceText);
	});

	// The footer sits on the bottom edge: keep toasts above it.
	$effect(() => liftToasts());

	/** The slot's last motor result (null = never tested). */
	const h = $derived(item.health ?? null);
	/** Staff (not owner/admin) may change the stock of a slot that has a product. */
	const canStock = $derived(canEdit || item.name !== '');
	const productDirty = $derived(
		photo !== null ||
			form.name.trim() !== base.name ||
			form.size.trim() !== base.size ||
			form.price !== base.price ||
			form.enabled !== base.enabled ||
			form.maxStock !== base.maxStock
	);
	const stockDirty = $derived(form.stock !== base.stock);
	const dirty = $derived((canEdit && productDirty) || (canStock && stockDirty));
	/** Why the product cannot be saved, or null. */
	const problem = $derived(
		!canEdit || !productDirty
			? null
			: form.name.trim().length < 1
				? 'Enter a name to save.'
				: form.price < 1 || form.price > MAX_PRICE
					? 'Enter a price to save.'
					: null
	);

	// Slot order for Prev/Next.
	const order = $derived([...items].sort((a, b) => a.slot - b.slot));
	const index = $derived(order.findIndex((i) => i.slot === item.slot));
	const prevItem = $derived(index > 0 ? order[index - 1]! : null);
	const nextItem = $derived(index >= 0 && index < order.length - 1 ? order[index + 1]! : null);

	/** What the preview shows: the picked photo, none, or the current one. */
	const preview = $derived<Item>({
		...item,
		name: form.name || item.name,
		image: photo === 'remove' ? null : photo ? photo.url : item.image
	});

	function key(k: string) {
		if (!canEdit) return;
		if (k === 'del') priceText = priceText.slice(0, -1);
		else if (k === 'clear') priceText = '';
		else {
			const next = (priceText === '0' ? '' : priceText) + k;
			if (Number(next) <= MAX_PRICE) priceText = next.replace(/^0+(?=\d)/, '');
		}
	}

	async function pick(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		error = null;
		picking = true;
		try {
			const blob = await preparePhoto(file);
			if (destroyed) return;
			if (photo && photo !== 'remove') URL.revokeObjectURL(photo.url);
			photo = { blob, url: URL.createObjectURL(blob) };
		} catch (err) {
			if (!destroyed) error = (err as Error).message;
		} finally {
			picking = false;
		}
	}

	function dropPhoto() {
		if (photo && photo !== 'remove') URL.revokeObjectURL(photo.url);
		photo = item.image ? 'remove' : null;
	}

	$effect(() => () => {
		destroyed = true;
		if (photo && photo !== 'remove') URL.revokeObjectURL(photo.url);
	});

	function setMax(n: number) {
		form.maxStock = Math.max(1, Math.min(MAX_STOCK, n));
		form.stock = Math.min(form.stock, form.maxStock);
	}
	function setStock(n: number) {
		form.stock = Math.max(0, Math.min(form.maxStock, n));
	}

	function fail(text: string): false {
		error = text;
		toastError(text);
		return false;
	}

	/** Save what changed (product + stock in one request for an owner/admin). True when all saved. */
	async function persist(): Promise<boolean> {
		// The footer already shows the problem next to Save.
		if (problem) return false;
		if (!dirty) return true;
		saving = true;
		error = null;
		try {
			let latest: Item[] | null = null;
			if (canEdit && productDirty) {
				const product = {
					name: form.name.trim(),
					size: form.size.trim(),
					price: form.price,
					enabled: form.enabled,
					maxStock: form.maxStock,
					stock: Math.min(form.stock, form.maxStock)
				};
				const r = await staffPost('/api/staff/products', { action: 'save', slot: item.slot, product });
				if (!r.ok) return fail(r.message ?? `Could not save (${r.err}).`);
				latest = r.items as Item[];
				base = { ...product };
				if (photo === 'remove') {
					const p = await staffPost('/api/staff/products', { action: 'remove_photo', slot: item.slot });
					if (p.ok) latest = p.items as Item[];
					photo = null;
				} else if (photo) {
					const p = await uploadPhoto(item.slot, photo.blob);
					if (!p.ok) {
						onsaved(latest);
						return fail(`Saved, but the photo was not: ${p.message ?? p.err}`);
					}
					latest = p.items as Item[];
					URL.revokeObjectURL(photo.url);
					photo = null;
				}
			} else if (canStock && stockDirty) {
				const r = await staffPost('/api/staff/stock', { action: 'set', slot: item.slot, stock: form.stock });
				if (!r.ok) return fail(r.message ?? `Could not change stock (${r.err}).`);
				latest = r.items as Item[];
				base.stock = form.stock;
			}
			if (latest) onsaved(latest);
			return true;
		} finally {
			saving = false;
		}
	}

	async function save() {
		const code = slotCode(item);
		const name = (canEdit ? form.name : item.name).trim();
		if (await persist()) {
			toast(`Saved ${code}${name ? `: ${name}` : ''}`);
			onclose();
		}
	}

	/** Prev/Next: save first if anything changed; stay (with the error) if that fails. */
	async function go(to: Item | null) {
		if (!to || saving || picking || askDiscard) return;
		if (dirty) {
			const code = slotCode(item);
			if (!(await persist())) return;
			toast(`Saved ${code}`);
		}
		onnav(to.slot);
	}

	// Horizontal swipe on the dialog = Prev/Next (not from text fields).
	let swipe: { x: number; y: number; t: number; id: number } | null = null;
	let swallowClickUntil = 0;
	function swipeStart(e: PointerEvent) {
		const t = e.target as HTMLElement | null;
		swipe = t?.closest('input, textarea, [data-noswipe]') ? null : { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId };
	}
	function swipeEnd(e: PointerEvent) {
		const s = swipe;
		swipe = null;
		if (!s || s.id !== e.pointerId) return;
		const dx = e.clientX - s.x;
		const dy = e.clientY - s.y;
		if (Math.abs(dx) < 90 || Math.abs(dx) < 2 * Math.abs(dy) || e.timeStamp - s.t > 800) return;
		// The swipe must not also press the button it ended on.
		swallowClickUntil = e.timeStamp + 400;
		void go(dx < 0 ? nextItem : prevItem);
	}
	function swallowClick(e: MouseEvent) {
		if (e.timeStamp < swallowClickUntil) {
			e.stopPropagation();
			e.preventDefault();
		}
	}

	async function runTest() {
		if (test?.state === 'running') return;
		const code = slotCode(item);
		test = { state: 'running', text: 'Running…' };
		const r = (await staffPost('/api/staff/test-motor', { slot: item.slot })) as PostResult & Partial<MotorTestResult> & { items?: Item[] };
		const next = r.ok
			? { state: 'ok' as const, text: r.stock ? `Motor OK · stock ${r.stock[0]} → ${r.stock[1]}` : 'Motor OK' }
			: {
					state: 'fail' as const,
					text: r.reason
						? `Fault: ${r.reason}`
						: r.err === 'busy'
							? 'Busy, try again'
							: r.err === 'job_running'
								? 'A test run is going'
								: `Not tested: ${r.err}`
				};
		if (destroyed) return;
		test = next;
		// A passed test dropped an item: the saved stock went down; follow it unless staff edited it.
		if (r.stock) {
			if (form.stock === base.stock) form.stock = r.stock[1];
			base.stock = r.stock[1];
		}
		if (Array.isArray(r.items)) onsaved(r.items);
		if (next.state === 'ok') toast(`${code}: ${next.text}`);
		else if (r.reason) toastError(`${code}: ${r.reason}. Out of order until a test passes.`);
		else toastError(`${code}: ${next.text}`);
	}

	async function copy() {
		if (copyTo.size === 0 || saving) return;
		saving = true;
		error = null;
		const to = [...copyTo].sort((a, b) => a - b);
		const r = await staffPost('/api/staff/products', { action: 'copy', from: item.slot, to });
		saving = false;
		if (!r.ok) {
			fail(r.message ?? `Could not copy (${r.err}).`);
			return;
		}
		onsaved(r.items as Item[]);
		toast(`Copied ${slotCode(item)} to ${to.length} slot${to.length === 1 ? '' : 's'}`);
		copyTo = new Set();
		copyOpen = false;
	}

	function toggleCopy(slot: number) {
		const s = new Set(copyTo);
		if (s.has(slot)) s.delete(slot);
		else s.add(slot);
		copyTo = s;
	}

	function close() {
		if (dirty) askDiscard = true;
		else onclose();
	}

	const rows = $derived.by(() => {
		const m = new Map<number, Item[]>();
		for (const it of items) m.set(it.row, [...(m.get(it.row) ?? []), it]);
		return [...m.entries()].sort((a, b) => a[0] - b[0]);
	});
	function toggleRow(row: Item[]) {
		const others = row.filter((i) => i.slot !== item.slot);
		const all = others.every((i) => copyTo.has(i.slot));
		const s = new Set(copyTo);
		for (const i of others) {
			if (all) s.delete(i.slot);
			else s.add(i.slot);
		}
		copyTo = s;
	}

	const input = 'h-16 w-full rounded-xl border-2 border-aqua/40 bg-deepest px-4 text-xl text-white disabled:opacity-70';
	const label = 'flex flex-col gap-1 text-lg text-aqua-light';
	const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'del'];
	const stepBtn = 'grid size-16 shrink-0 place-items-center rounded-xl border-2 border-aqua/40 active:bg-mid/50 disabled:opacity-30';
	const navBtn = 'grid size-16 shrink-0 place-items-center rounded-full border-2 border-aqua/40 bg-deepest text-aqua-light active:bg-mid/50 disabled:opacity-25';
</script>

<div
	{@attach portal}
	class="fixed inset-0 z-40 flex items-end justify-center bg-deepest/80 wide:items-center wide:p-6"
	role="dialog"
	aria-modal="true"
	aria-labelledby="editor-title"
	tabindex="-1"
	onpointerdown={swipeStart}
	onpointerup={swipeEnd}
	onpointercancel={() => (swipe = null)}
	onclickcapture={swallowClick}
>
	<button type="button" class="absolute inset-0" aria-label="Close" onclick={close}></button>
	<div
		class="relative flex max-h-[94%] w-full touch-pan-y flex-col rounded-t-3xl border-2 border-gold/60 bg-deep shadow-2xl wide:max-h-full wide:max-w-[1500px] wide:rounded-3xl"
	>
		<div class="flex shrink-0 items-center gap-2 border-b border-aqua/20 px-3 py-3 sm:px-5">
			<button type="button" class={navBtn} aria-label="Previous slot" disabled={!prevItem || saving || picking} onclick={() => go(prevItem)} data-testid="editor-prev">
				<ChevronLeft class="size-9" />
			</button>
			<div class="flex shrink-0 items-baseline gap-1.5 whitespace-nowrap" data-testid="editor-pos">
				<span class="rounded-lg bg-deepest px-2 py-0.5 font-display text-2xl font-black text-aqua-light">{slotCode(item)}</span>
				<span class="text-xl font-bold text-muted tabular-nums">· {index + 1} of {order.length}</span>
			</div>
			<button type="button" class={navBtn} aria-label="Next slot" disabled={!nextItem || saving || picking} onclick={() => go(nextItem)} data-testid="editor-next">
				<ChevronRight class="size-9" />
			</button>
			<h2 id="editor-title" class="min-w-0 flex-1 truncate pl-2 font-display text-3xl font-black">
				{canEdit ? 'Edit product' : 'Product'}
			</h2>
			<button type="button" class="grid size-16 place-items-center rounded-full bg-deepest text-aqua-light" aria-label="Close" onclick={close}>
				<X class="size-8" />
			</button>
		</div>

		<ScrollArea class="min-h-0 flex-1" scrollClass="p-5">
			<div class="grid gap-5 wide:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
				<div class="flex min-w-0 flex-col gap-4">
				<fieldset disabled={!canEdit || saving} class="flex min-w-0 flex-col gap-4">
					<div class="flex gap-4">
						<ProductImage item={preview} class="aspect-[4/3] w-56 shrink-0 rounded-2xl text-2xl" />
						<div class="flex min-w-0 flex-1 flex-col justify-center gap-2">
							{#if canEdit}
								<input bind:this={fileInput} type="file" accept={PHOTO_ACCEPT} class="hidden" onchange={pick} />
								<button
									type="button"
									class="flex h-16 items-center justify-center gap-2 rounded-xl border-2 border-aqua/50 bg-deepest text-xl font-bold text-aqua-light active:bg-mid/50 disabled:opacity-50"
									disabled={picking}
									onclick={() => fileInput?.click()}
								>
									<ImageUp class="size-7" /> {picking ? 'Preparing…' : item.image || photo ? 'Change photo' : 'Add photo'}
								</button>
								{#if (item.image && photo !== 'remove') || (photo && photo !== 'remove')}
									<button type="button" class="h-14 rounded-xl border-2 border-coral/50 text-lg font-bold text-coral-ink" onclick={dropPhoto}>
										Remove photo
									</button>
								{/if}
								<p class="text-base text-muted">
									{photo === 'remove' ? 'Photo will be removed on Save.' : photo ? 'New photo: saved with Save or Next.' : 'PNG, WebP or JPEG, up to 2 MB.'}
								</p>
							{:else}
								<p class="text-lg text-muted">{whoMay(canEditCatalog)} can change products.</p>
							{/if}
						</div>
					</div>

					<label class={label}>Name <input class={input} maxlength="40" bind:value={form.name} placeholder="e.g. Coke" /></label>
					<label class={label}>Size <input class={input} maxlength="20" bind:value={form.size} placeholder="e.g. 500mL" /></label>

					<button
						type="button"
						role="switch"
						aria-checked={form.enabled}
						class="flex h-16 items-center justify-between rounded-xl border-2 px-4 text-xl font-bold {form.enabled
							? 'border-credit text-credit'
							: 'border-aqua/30 text-muted'}"
						onclick={() => (form.enabled = !form.enabled)}
					>
						For sale <span>{form.enabled ? 'On' : 'Off'}</span>
					</button>

				</fieldset>

				{#if canStock}
					<fieldset disabled={saving} class="flex min-w-0 flex-col gap-3 rounded-2xl border-2 border-aqua/30 bg-deepest/60 p-3" aria-label="Stock">
						<div class="flex items-center gap-2">
							<span class="flex-1 font-display text-2xl font-black">Stock</span>
							<button type="button" class={stepBtn} aria-label="One less" disabled={form.stock <= 0} onclick={() => setStock(form.stock - 1)}><Minus class="size-7" /></button>
							<span
								class="w-24 text-center font-display text-3xl font-black tabular-nums {form.stock <= 0 ? 'text-coral-ink' : form.stock < form.maxStock ? 'text-gold' : 'text-credit'}"
								data-testid="editor-stock">{form.stock}<span class="text-xl text-muted">/{form.maxStock}</span></span
							>
							<button type="button" class={stepBtn} aria-label="One more" disabled={form.stock >= form.maxStock} onclick={() => setStock(form.stock + 1)}><Plus class="size-7" /></button>
							<button
								type="button"
								class="h-16 w-[5.5rem] shrink-0 rounded-xl border-2 border-credit/60 text-xl font-bold text-credit active:bg-mid/50 disabled:opacity-30"
								disabled={form.stock >= form.maxStock}
								onclick={() => setStock(form.maxStock)}>Max</button
							>
						</div>
						<div class="flex items-center gap-2">
							<span class="flex-1 text-lg text-aqua-light">Max stock (capacity)</span>
							<button type="button" class={stepBtn} aria-label="Less capacity" disabled={!canEdit || form.maxStock <= 1} onclick={() => setMax(form.maxStock - 1)}><Minus class="size-7" /></button>
							<span class="w-24 text-center font-display text-3xl font-black tabular-nums">{form.maxStock}</span>
							<button type="button" class={stepBtn} aria-label="More capacity" disabled={!canEdit || form.maxStock >= MAX_STOCK} onclick={() => setMax(form.maxStock + 1)}><Plus class="size-7" /></button>
							<span class="w-[5.5rem] shrink-0"></span>
						</div>
						<p
							class="rounded-xl border px-3 py-2 text-lg font-bold {h?.status === 'fault'
								? 'border-coral/70 bg-coral/15 text-coral-ink'
								: h?.status === 'ok'
									? 'border-credit/40 text-credit'
									: 'border-aqua/20 text-muted'}"
							data-testid="editor-health"
						>
							{#if !h}Motor not tested yet{:else if h.status === 'ok'}Motor OK{:else}Out of order: {h.reason ?? 'motor fault'}{/if}
							{#if h}<span class="block text-base font-normal text-muted">{h.source === 'vend' ? 'customer vend' : `test${h.by ? ` by ${h.by}` : ''}`} · {fmtTime(h.at)}</span>{/if}
						</p>
						<button
							type="button"
							class="h-16 rounded-xl border-2 text-xl font-bold disabled:opacity-60 {test?.state === 'ok'
								? 'border-credit/60 text-credit'
								: test?.state === 'fail'
									? 'border-coral/70 text-coral-ink'
									: 'border-aqua/40 text-aqua-light active:bg-mid/50'}"
							disabled={test?.state === 'running'}
							onclick={runTest}
							data-testid="editor-test"
						>
							{test ? test.text : 'Test motor'}
						</button>
						<p class="text-base text-muted">Saved with Save or Prev/Next. "Test motor" turns the motor once without a sale (works with the door open); if it passes with stock, one item drops and the stock goes down by one.</p>
					</fieldset>
				{/if}
				</div>

				<fieldset disabled={!canEdit || saving} class="flex min-w-0 flex-col gap-3">
					<div class="flex items-baseline justify-between rounded-2xl border-2 border-gold/50 bg-deepest px-5 py-3">
						<span class="text-xl text-aqua-light">Price</span>
						<span class="font-display text-5xl font-black tabular-nums {form.price >= 1 ? 'text-gold' : 'text-muted'}" data-testid="price">
							{form.price >= 1 ? peso(form.price) : '—'}
						</span>
					</div>
					{#if canEdit}
						<div class="flex flex-wrap gap-2">
							{#each live.settings.payments.acceptedBills as b (b)}
								<button
									type="button"
									class="h-16 min-w-24 flex-1 rounded-xl border-2 text-xl font-black {form.price === b
										? 'border-gold bg-gold text-deepest'
										: 'border-gold/50 text-gold active:bg-mid/50'}"
									onclick={() => (priceText = String(b))}>{peso(b)}</button
								>
							{/each}
						</div>
						<div class="grid grid-cols-3 gap-2">
							{#each keys as k (k)}
								<button
									type="button"
									class="grid h-16 place-items-center rounded-xl border-2 border-aqua/30 bg-deepest text-3xl font-black active:bg-mid/60"
									aria-label={k === 'del' ? 'Delete digit' : k === 'clear' ? 'Clear price' : k}
									onclick={() => key(k)}
								>
									{#if k === 'del'}<Delete class="size-8" />{:else if k === 'clear'}<span class="text-xl">Clear</span>{:else}{k}{/if}
								</button>
							{/each}
						</div>
						<p class="text-base text-muted">Any whole price from {peso(1)} to {peso(MAX_PRICE)}. Customers pay with {live.settings.payments.acceptedBills.map(peso).join(' / ')} bills.</p>
					{/if}

					{#if canEdit}
						<div class="mt-2 rounded-2xl border-2 border-aqua/30 bg-deepest/60 p-3">
							<button
								type="button"
								class="flex h-16 w-full items-center justify-center gap-2 rounded-xl border-2 border-aqua/50 text-xl font-bold text-aqua-light disabled:opacity-40"
								aria-expanded={copyOpen}
								disabled={dirty || item.name === ''}
								onclick={() => (copyOpen = !copyOpen)}
							>
								<Copy class="size-7" /> Copy this product to other slots…
							</button>
							{#if dirty}
								<p class="mt-2 text-base text-gold">Save first, then copy.</p>
							{/if}
							{#if copyOpen && !dirty}
								<p class="mt-3 text-base text-muted">Copies name, size, price, on/off, max stock and photo. Stock stays.</p>
								<div class="mt-2 flex flex-col gap-1.5">
									{#each rows as [row, its] (row)}
										<div class="flex items-center gap-1.5">
											<button type="button" class="h-12 w-12 shrink-0 rounded-lg border border-gold/50 font-black text-gold" aria-label="Select row {String.fromCharCode(64 + row)}" onclick={() => toggleRow(its)}>
												{String.fromCharCode(64 + row)}
											</button>
											<div class="grid flex-1 gap-1.5" style="grid-template-columns: repeat({its.length}, minmax(0, 1fr))">
												{#each its as it (it.slot)}
													{@const self = it.slot === item.slot}
													{@const on = copyTo.has(it.slot)}
													<button
														type="button"
														disabled={self}
														aria-pressed={on}
														title={it.name || 'empty'}
														class="h-12 rounded-lg border-2 text-sm font-bold tabular-nums {self
															? 'border-gold bg-gold/30 text-gold'
															: on
																? 'border-credit bg-credit text-deepest'
																: 'border-aqua/25 text-aqua-light'}"
														onclick={() => toggleCopy(it.slot)}>{it.col}</button
													>
												{/each}
											</div>
										</div>
									{/each}
								</div>
								<button
									type="button"
									class="mt-3 h-16 w-full rounded-xl bg-credit text-xl font-black text-deepest disabled:opacity-40"
									disabled={copyTo.size === 0 || saving}
									onclick={copy}
								>
									Copy to {copyTo.size} slot{copyTo.size === 1 ? '' : 's'}
								</button>
							{/if}
						</div>
					{/if}
				</fieldset>
			</div>
		</ScrollArea>

		<div class="flex shrink-0 items-center gap-3 border-t border-aqua/20 px-5 py-3">
			<p class="min-w-0 flex-1 text-lg font-bold {error || problem ? 'text-coral-ink' : 'text-gold'}" data-testid="editor-status">
				{error ?? (dirty ? (problem ?? 'Unsaved changes') : '')}
			</p>
			{#if canStock}
				<button type="button" class="h-16 rounded-2xl border-2 border-aqua/40 bg-deepest px-6 text-xl font-bold text-aqua-light" onclick={close}>Cancel</button>
				<button type="button" class="h-16 rounded-2xl bg-credit px-10 text-xl font-black text-deepest disabled:opacity-40" disabled={!dirty || !!problem || saving || picking} onclick={save}>
					{saving ? 'Saving…' : 'Save'}
				</button>
			{:else}
				<button type="button" class="h-16 rounded-2xl border-2 border-aqua/40 bg-deepest px-8 text-xl font-bold text-aqua-light" onclick={onclose}>Close</button>
			{/if}
		</div>
	</div>

	{#if askDiscard}
		<div class="fixed inset-0 z-50 grid place-items-center bg-deepest/85 p-6" role="alertdialog" aria-modal="true" aria-label="Discard changes?">
			<div class="flex w-full max-w-lg flex-col gap-5 rounded-3xl border-2 border-gold/70 bg-deep p-8 text-center">
				<p class="font-display text-4xl font-black">Discard changes?</p>
				<div class="grid grid-cols-2 gap-3">
					<button type="button" class="h-16 rounded-2xl border-2 border-aqua/50 bg-deepest text-xl font-bold text-aqua-light" onclick={() => (askDiscard = false)}>Keep editing</button>
					<button type="button" class="h-16 rounded-2xl bg-coral text-xl font-black text-coral-on" onclick={onclose}>Discard</button>
				</div>
			</div>
		</div>
	{/if}
</div>
