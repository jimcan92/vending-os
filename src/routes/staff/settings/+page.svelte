<script lang="ts">
	import { portal } from '#lib/portal.ts';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import { onMount } from 'svelte';
	import { beforeNavigate, goto, invalidateAll, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import {
		BILL_OPTIONS,
		LIGHT_CUES,
		LIGHT_PALETTE,
		SETTINGS_GROUPS,
		type AdSetting,
		type KioskSettings,
		type LightCue,
		type SettingsGroup
	} from '#lib/settings.ts';
	import LedDot from '#lib/components/LedDot.svelte';
	import { staffPost } from '#lib/staff-client.ts';
	import { setLiveSettings } from '#lib/live.svelte.ts';
	import { staffLeave } from '#lib/staff-leave.svelte.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const GROUP_LABEL: Record<SettingsGroup, string> = {
		business: 'Business',
		payments: 'Payments',
		screen: 'Screen',
		ads: 'Ads',
		lights: 'Lights and sound'
	};
	const CUE_LABEL: Record<LightCue, string> = {
		idle: 'Waiting for a customer (slow pulse)',
		credit: 'Credit inserted (steady)',
		vending: 'Vending (fast blink)',
		fault: 'Motor fault (blink)',
		staff: 'Staff mode (steady)'
	};
	const isGroup = (g: string | null): g is SettingsGroup => SETTINGS_GROUPS.includes(g as SettingsGroup);

	// One group at a time; `?g=` keeps it across reloads. Switching uses shallow routing (no load).
	// svelte-ignore state_referenced_locally
	let group = $state<SettingsGroup>(isGroup(page.url.searchParams.get('g')) ? (page.url.searchParams.get('g') as SettingsGroup) : 'business');
	function showGroup(g: SettingsGroup) {
		group = g;
		const url = new URL(page.url.href);
		url.searchParams.set('g', g);
		replaceState(url, {});
	}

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
	// What is saved; a group differing from it has unsaved edits.
	// svelte-ignore state_referenced_locally
	let saved = $state(JSON.stringify(fromData()));
	let saving = $state(false);
	let message = $state<{ ok: boolean; text: string } | null>(null);
	const ro = $derived(!data.canEdit);

	const dirtyGroups = $derived.by(() => {
		const base = JSON.parse(saved) as KioskSettings;
		return new Set(SETTINGS_GROUPS.filter((g) => JSON.stringify(form[g]) !== JSON.stringify(base[g])));
	});
	const dirty = $derived(!ro && dirtyGroups.size > 0);

	// "Discard changes?" before leaving Settings with unsaved edits.
	let ask = $state<((ok: boolean) => void) | null>(null);
	function confirmDiscard(): Promise<boolean> {
		if (!dirty) return Promise.resolve(true);
		return new Promise((resolve) => {
			ask = (ok) => {
				ask = null;
				resolve(ok);
			};
		});
	}

	onMount(() => {
		staffLeave.bypass = false;
		staffLeave.confirm = confirmDiscard;
		return () => {
			if (staffLeave.confirm === confirmDiscard) staffLeave.confirm = null;
		};
	});

	beforeNavigate((nav) => {
		if (!dirty || staffLeave.bypass || nav.type === 'leave' || !nav.to) return;
		// Same page (only ?g= changed): not leaving.
		if (nav.to.url.pathname === page.url.pathname) return;
		nav.cancel();
		const to = nav.to.url;
		void confirmDiscard().then((ok) => {
			if (!ok) return;
			staffLeave.bypass = true;
			void goto(to, { replaceState: true });
		});
	});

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
			form = fromData();
			saved = JSON.stringify(fromData());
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

<div class="mx-auto grid w-full max-w-5xl gap-4 {ro ? 'pb-4' : 'pb-28'} wide:max-w-[1600px] wide:grid-cols-[16rem_minmax(0,1fr)] wide:items-start">
	<!-- Groups: chips under the header in portrait, a vertical list on wide screens. -->
	<nav class="grid grid-cols-5 gap-2 wide:sticky wide:top-0 wide:grid-cols-1" aria-label="Settings groups">
		{#each SETTINGS_GROUPS as g (g)}
			<button
				type="button"
				class="relative flex h-16 items-center justify-center gap-2 rounded-2xl border-2 px-3 text-center text-xl leading-tight font-bold wide:justify-start wide:text-left wide:px-5 {group === g
					? 'border-gold bg-deep text-gold'
					: 'border-aqua/30 bg-deepest/70 text-aqua-light active:bg-mid/50'}"
				aria-current={group === g ? 'true' : undefined}
				onclick={() => showGroup(g)}
			>
				{GROUP_LABEL[g]}
				{#if dirtyGroups.has(g) && !ro}
					<span class="size-3 shrink-0 rounded-full bg-gold" aria-label="unsaved changes"></span>
				{/if}
			</button>
		{/each}
		<p class="hidden pt-2 text-base text-muted wide:block">Colours and the logo are set in brand.ts, not here.</p>
	</nav>

	<div class="flex min-w-0 flex-col gap-4">
	{#if ro}
		<p class="rounded-2xl border-2 border-gold/60 bg-gold/10 p-4 text-lg font-bold text-gold">
			View only. Only an owner can change settings.
		</p>
	{/if}

	<fieldset disabled={ro} class="flex min-w-0 flex-col gap-4">
		{#if group === 'business'}
		<section class="flex flex-col gap-3 rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
			<h2 class="font-display text-2xl font-black">Business</h2>
			<div class="grid gap-3 wide:grid-cols-2">
				<label class={label}>Display name <input class={input} maxlength="60" bind:value={form.business.name} /></label>
				<label class={label}>Short name <input class={input} maxlength="30" bind:value={form.business.shortName} /></label>
				<label class={label}>Location line <input class={input} maxlength="80" bind:value={form.business.location} /></label>
				<label class={label}>Welcome text <input class={input} maxlength="120" bind:value={form.business.welcome} /></label>
			</div>
		</section>
		{:else if group === 'payments'}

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
		{:else if group === 'screen'}
		<section class="flex flex-col gap-3 rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
			<h2 class="font-display text-2xl font-black">Screen</h2>
			{#each steppers as s (s.key)}
				<div class="flex items-center gap-3 border-t border-aqua/15 pt-3 first-of-type:border-t-0 first-of-type:pt-0">
					<span class="flex-1 text-lg text-aqua-light">{s.label}</span>
					<button type="button" class="grid size-16 place-items-center rounded-xl border-2 border-aqua/40 active:bg-mid/50" aria-label="Less" onclick={() => step(s.key, -s.by, s.min, s.max)}><Minus class="size-7" /></button>
					<span class="w-20 text-center font-display text-3xl font-black tabular-nums">{form.screen[s.key]}</span>
					<button type="button" class="grid size-16 place-items-center rounded-xl border-2 border-aqua/40 active:bg-mid/50" aria-label="More" onclick={() => step(s.key, s.by, s.min, s.max)}><Plus class="size-7" /></button>
				</div>
			{/each}
		</section>
		{:else if group === 'lights'}
		<section class="flex flex-col gap-3 rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
			<h2 class="font-display text-2xl font-black">Lights and sound</h2>
			<div class="grid gap-2 wide:grid-cols-2">
				{#each [{ key: 'light', label: 'Front light (RGB)' }, { key: 'sounds', label: 'Beeps (bill, sale, error, staff)' }] as t (t.key)}
					{@const on = form.lights[t.key as 'light' | 'sounds']}
					<button
						type="button"
						role="switch"
						aria-checked={on}
						class="flex h-16 items-center justify-between rounded-xl border-2 px-4 text-xl font-bold {on
							? 'border-credit text-credit'
							: 'border-aqua/30 text-muted'}"
						onclick={() => (form.lights[t.key as 'light' | 'sounds'] = !on)}
					>
						{t.label} <span>{on ? 'On' : 'Off'}</span>
					</button>
				{/each}
			</div>
			<div class="flex flex-col gap-3 {form.lights.light ? '' : 'opacity-50'}">
				{#each LIGHT_CUES as cue (cue)}
					<div class="flex flex-col gap-2 border-t border-aqua/15 pt-3 wide:flex-row wide:items-center">
						<span class="flex items-center gap-3 text-lg text-aqua-light wide:w-80 wide:shrink-0">
							<LedDot
								mode={cue === 'idle' ? 'pulse' : cue === 'vending' || cue === 'fault' ? 'blink' : 'on'}
								color={form.lights.colors[cue]}
								period={cue === 'idle' ? 3000 : cue === 'vending' ? 300 : 1000}
								class="size-8"
							/>
							{CUE_LABEL[cue]}
						</span>
						<div class="grid flex-1 grid-cols-8 gap-2" role="radiogroup" aria-label="{CUE_LABEL[cue]} colour">
							{#each LIGHT_PALETTE as c (c.hex)}
								{@const picked = form.lights.colors[cue] === c.hex}
								<button
									type="button"
									role="radio"
									aria-checked={picked}
									aria-label={c.name}
									title={c.name}
									class="h-14 rounded-xl border-4 {picked ? 'border-gold' : 'border-transparent'}"
									style="background: {c.hex}"
									onclick={() => (form.lights.colors[cue] = c.hex)}
								></button>
							{/each}
						</div>
					</div>
				{/each}
			</div>
			<p class="text-base text-muted">The small status light is on whenever the kiosk is connected. With no kiosk, the controller shows its own red "offline" light.</p>
		</section>
		{:else}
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
			<div class="grid gap-2 min-[1300px]:wide:grid-cols-2">
			{#each form.ads.items as ad, i (ad.src)}
				<div class="flex items-center gap-2 rounded-xl border border-aqua/20 bg-deepest/60 p-2 {form.ads.enabled ? '' : 'opacity-50'}">
					<img src={ad.src} alt="" class="h-20 w-12 shrink-0 rounded-md bg-deep object-cover" />
					<span class="min-w-0 flex-1 truncate text-lg">{ad.src.split('/').pop()}</span>
					<button type="button" class="grid size-16 place-items-center rounded-xl border-2 border-aqua/40 disabled:opacity-30" aria-label="Move up" disabled={ro || i === 0} onclick={() => move(i, -1)}><ArrowUp class="size-6" /></button>
					<button type="button" class="grid size-16 place-items-center rounded-xl border-2 border-aqua/40 disabled:opacity-30" aria-label="Move down" disabled={ro || i === form.ads.items.length - 1} onclick={() => move(i, 1)}><ArrowDown class="size-6" /></button>
					<button
						type="button"
						role="switch"
						aria-checked={ad.enabled}
						class="h-16 w-20 rounded-xl border-2 text-lg font-bold {ad.enabled ? 'border-credit text-credit' : 'border-aqua/30 text-muted'}"
						onclick={() => (ad.enabled = !ad.enabled)}>{ad.enabled ? 'On' : 'Off'}</button
					>
				</div>
			{/each}
			</div>
			<p class="text-base text-muted">Uploading new ads comes later; for now copy files to static/ads/ and list them in manifest.json.</p>
		</section>
		{/if}
	</fieldset>

	<p class="text-base text-muted wide:hidden">Colours and the logo are set in brand.ts, not here.</p>
	</div>
</div>

{#if !ro}
	<div class="fixed inset-x-0 bottom-18 z-10 [@media(max-height:760px)]:bottom-16 border-t-2 border-aqua/40 bg-deepest/95 px-4 py-3">
		<div class="mx-auto flex max-w-5xl items-center gap-3 wide:max-w-[1600px]">
			<p class="min-w-0 flex-1 text-lg font-bold {message?.ok ? 'text-credit' : message ? 'text-coral-ink' : 'text-gold'}" role="status">
				{message?.text ?? (dirty ? `Unsaved changes: ${[...dirtyGroups].map((g) => GROUP_LABEL[g]).join(', ')}` : '')}
			</p>
			<button type="button" class="h-16 rounded-2xl border-2 border-aqua/40 bg-deep px-6 text-xl font-bold text-aqua-light disabled:opacity-40" onclick={reset} disabled={saving || !dirty}>Undo</button>
			<button type="button" class="h-16 rounded-2xl bg-credit px-8 text-xl font-black text-deepest disabled:opacity-40" onclick={save} disabled={saving || !dirty}>
				{saving ? 'Saving…' : 'Save'}
			</button>
		</div>
	</div>
{/if}

{#if ask}
	<div {@attach portal} class="fixed inset-0 z-50 grid place-items-center bg-deepest/85 p-6" role="dialog" aria-modal="true" aria-label="Discard changes?">
		<div class="flex w-full max-w-lg flex-col gap-5 rounded-3xl border-2 border-gold/70 bg-deep p-8 text-center">
			<p class="font-display text-4xl font-black">Discard changes?</p>
			<p class="text-xl text-aqua-light">Unsaved: {[...dirtyGroups].map((g) => GROUP_LABEL[g]).join(', ')}</p>
			<div class="grid grid-cols-2 gap-3">
				<button type="button" class="h-16 rounded-2xl border-2 border-aqua/50 bg-deepest text-xl font-bold text-aqua-light" onclick={() => ask?.(false)}>Keep editing</button>
				<button type="button" class="h-16 rounded-2xl bg-coral text-xl font-black text-coral-on" onclick={() => ask?.(true)}>Discard</button>
			</div>
		</div>
	</div>
{/if}
