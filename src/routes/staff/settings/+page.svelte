<script lang="ts">
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import { invalidateAll } from '$app/navigation';
	import { BILL_OPTIONS, type AdSetting, type KioskSettings } from '#lib/settings.ts';
	import { staffPost } from '#lib/staff-client.ts';
	import { setLiveSettings } from '#lib/live.svelte.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	function fromData(): KioskSettings {
		const s = structuredClone($state.snapshot(data.settings)) as KioskSettings;
		// Manifest ads not in the saved order play after the listed ones, enabled.
		const listed = new Set(s.ads.items.map((a) => a.src));
		const known = new Set(data.manifest.map((a) => a.src));
		s.ads.items = [
			...s.ads.items.filter((a) => known.has(a.src)),
			...data.manifest.filter((a) => !listed.has(a.src)).map((a): AdSetting => ({ src: a.src, enabled: true }))
		];
		return s;
	}

	// svelte-ignore state_referenced_locally
	let form = $state(fromData());
	let saving = $state(false);
	let message = $state<{ ok: boolean; text: string } | null>(null);
	const ro = $derived(!data.canEdit);

	function toggleBill(b: number) {
		const set = new Set(form.payments.acceptedBills);
		if (set.has(b)) set.delete(b);
		else set.add(b);
		form.payments.acceptedBills = [...set].sort((x, y) => x - y);
	}

	function step(key: 'idleSeconds' | 'resultSeconds' | 'lowStockThreshold', by: number, min: number, max: number) {
		form.screen[key] = Math.min(max, Math.max(min, form.screen[key] + by));
	}

	function move(i: number, by: number) {
		const items = form.ads.items;
		const j = i + by;
		if (j < 0 || j >= items.length) return;
		[items[i], items[j]] = [items[j]!, items[i]!];
	}

	async function save() {
		saving = true;
		message = null;
		const r = await staffPost('/api/staff/settings', { settings: $state.snapshot(form) });
		saving = false;
		if (r.ok) {
			message = { ok: true, text: 'Saved. The customer screen uses the new settings now.' };
			setLiveSettings(r.settings as KioskSettings);
			await invalidateAll();
		} else {
			message = { ok: false, text: r.message ?? `Could not save (${r.err}).` };
		}
	}

	function reset() {
		form = fromData();
		message = null;
	}

	const steppers = [
		{ key: 'idleSeconds', label: 'Seconds idle before ads', min: 10, max: 3600, by: 5 },
		{ key: 'resultSeconds', label: 'Seconds on the "Enjoy" screen', min: 2, max: 60, by: 1 },
		{ key: 'lowStockThreshold', label: 'Show "N left" when stock ≤', min: 0, max: 10, by: 1 }
	] as const;

	const input = 'h-16 w-full rounded-xl border-2 border-aqua/40 bg-deepest px-4 text-xl text-white disabled:opacity-70';
	const label = 'flex flex-col gap-1 text-lg text-aqua-light';
</script>

<div class="mx-auto flex max-w-4xl flex-col gap-4 pb-28">
	{#if ro}
		<p class="rounded-2xl border-2 border-gold/60 bg-gold/10 p-4 text-lg font-bold text-gold">
			View only. Only an owner can change settings.
		</p>
	{/if}

	<fieldset disabled={ro} class="flex flex-col gap-4">
		<section class="flex flex-col gap-3 rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
			<h2 class="font-display text-2xl font-black">Business</h2>
			<label class={label}>Display name <input class={input} maxlength="60" bind:value={form.business.name} /></label>
			<label class={label}>Short name <input class={input} maxlength="30" bind:value={form.business.shortName} /></label>
			<label class={label}>Location line <input class={input} maxlength="80" bind:value={form.business.location} /></label>
			<label class={label}>Welcome text <input class={input} maxlength="120" bind:value={form.business.welcome} /></label>
		</section>

		<section class="flex flex-col gap-3 rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
			<h2 class="font-display text-2xl font-black">Payments</h2>
			<div class="text-lg text-aqua-light">Accepted bills</div>
			<div class="grid grid-cols-3 gap-2 sm:grid-cols-6">
				{#each BILL_OPTIONS as b (b)}
					{@const on = form.payments.acceptedBills.includes(b)}
					<button
						type="button"
						role="checkbox"
						aria-checked={on}
						class="h-16 rounded-xl border-2 text-xl font-black {on
							? 'border-credit bg-credit/15 text-credit'
							: 'border-aqua/30 text-muted'}"
						onclick={() => toggleBill(b)}>{b}</button
					>
				{/each}
			</div>
			<p class="text-base text-muted">This changes what the screen tells customers; the bill acceptor itself is set in the controller.</p>
			<label class="{label} max-w-48">Currency symbol <input class={input} maxlength="4" bind:value={form.payments.currency} /></label>
		</section>

		<section class="flex flex-col gap-3 rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
			<h2 class="font-display text-2xl font-black">Screen</h2>
			{#each steppers as s (s.key)}
				<div class="flex items-center gap-3">
					<span class="flex-1 text-lg text-aqua-light">{s.label}</span>
					<button type="button" class="grid size-16 place-items-center rounded-xl border-2 border-aqua/40 active:bg-mid/50" aria-label="Less" onclick={() => step(s.key, -s.by, s.min, s.max)}><Minus class="size-7" /></button>
					<span class="w-20 text-center font-display text-3xl font-black tabular-nums">{form.screen[s.key]}</span>
					<button type="button" class="grid size-16 place-items-center rounded-xl border-2 border-aqua/40 active:bg-mid/50" aria-label="More" onclick={() => step(s.key, s.by, s.min, s.max)}><Plus class="size-7" /></button>
				</div>
			{/each}
		</section>

		<section class="flex flex-col gap-3 rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
			<h2 class="font-display text-2xl font-black">Ads</h2>
			<button
				type="button"
				role="switch"
				aria-checked={form.ads.enabled}
				class="flex h-16 items-center justify-between rounded-xl border-2 px-4 text-xl font-bold {form.ads.enabled
					? 'border-credit text-credit'
					: 'border-aqua/30 text-muted'}"
				onclick={() => (form.ads.enabled = !form.ads.enabled)}
			>
				Attract mode (ads when idle) <span>{form.ads.enabled ? 'On' : 'Off'}</span>
			</button>
			{#if form.ads.items.length === 0}
				<p class="text-lg text-muted">No ads in static/ads/manifest.json.</p>
			{/if}
			{#each form.ads.items as ad, i (ad.src)}
				<div class="flex items-center gap-2 rounded-xl border border-aqua/20 bg-deepest/60 p-2 {form.ads.enabled ? '' : 'opacity-50'}">
					<img src={ad.src} alt="" class="h-20 w-12 shrink-0 rounded-md bg-deep object-cover" />
					<span class="min-w-0 flex-1 truncate text-lg">{ad.src.split('/').pop()}</span>
					<button type="button" class="grid size-14 place-items-center rounded-xl border-2 border-aqua/40 disabled:opacity-30" aria-label="Move up" disabled={ro || i === 0} onclick={() => move(i, -1)}><ArrowUp class="size-6" /></button>
					<button type="button" class="grid size-14 place-items-center rounded-xl border-2 border-aqua/40 disabled:opacity-30" aria-label="Move down" disabled={ro || i === form.ads.items.length - 1} onclick={() => move(i, 1)}><ArrowDown class="size-6" /></button>
					<button
						type="button"
						role="switch"
						aria-checked={ad.enabled}
						class="h-14 w-20 rounded-xl border-2 text-lg font-bold {ad.enabled ? 'border-credit text-credit' : 'border-aqua/30 text-muted'}"
						onclick={() => (ad.enabled = !ad.enabled)}>{ad.enabled ? 'On' : 'Off'}</button
					>
				</div>
			{/each}
			<p class="text-base text-muted">Uploading new ads comes later; for now copy files to static/ads/ and list them in manifest.json.</p>
		</section>
	</fieldset>

	<p class="text-base text-muted">Colours and the logo are set in brand.ts, not here.</p>
</div>

{#if !ro}
	<div class="fixed inset-x-0 bottom-18 z-10 [@media(max-height:760px)]:bottom-16 border-t-2 border-aqua/40 bg-deepest/95 px-4 py-3">
		<div class="mx-auto flex max-w-4xl items-center gap-3">
			<p class="min-w-0 flex-1 text-lg font-bold {message?.ok ? 'text-credit' : 'text-coral-ink'}" role="status">{message?.text ?? ''}</p>
			<button type="button" class="h-16 rounded-2xl border-2 border-aqua/40 bg-deep px-6 text-xl font-bold text-aqua-light" onclick={reset} disabled={saving}>Undo</button>
			<button type="button" class="h-16 rounded-2xl bg-credit px-8 text-xl font-black text-deepest disabled:opacity-50" onclick={save} disabled={saving}>
				{saving ? 'Saving…' : 'Save'}
			</button>
		</div>
	</div>
{/if}
