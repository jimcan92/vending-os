<script lang="ts">
	import { portal } from '#lib/portal.ts';
	import { onMount } from 'svelte';
	import { goto, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { staffPost, fmtTime } from '#lib/staff-client.ts';
	import { toast, toastError } from '#lib/toast.svelte.ts';
	import { peso, slotCode } from '#lib/format.ts';
	import { canClearCredit, whoMay } from '#lib/roles.ts';
	import ScrollArea from '#lib/components/ScrollArea.svelte';
	import LedDot from '#lib/components/LedDot.svelte';
	import MotorsPanel from '#lib/components/MotorsPanel.svelte';
	import type { MachineInfo } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// Sub-tabs (same pattern as Settings' groups); `?tab=` keeps it across reloads.
	const TABS = [
		['status', 'Status'],
		['motors', 'Motors'],
		['log', 'Log']
	] as const;
	type Tab = (typeof TABS)[number][0];
	const isTab = (t: string | null): t is Tab => TABS.some(([k]) => k === t);
	const q = page.url.searchParams.get('tab');
	let tab = $state<Tab>(isTab(q) ? q : 'status');
	function showTab(t: Tab) {
		tab = t;
		const url = new URL(page.url.href);
		url.searchParams.set('tab', t);
		replaceState(url, {});
		if (t === 'log') void poll(true);
	}

	// Live: re-read the status every 2 s (the log only on load / Refresh).
	// svelte-ignore state_referenced_locally
	let m = $state<MachineInfo>(data.machine);
	$effect(() => {
		m = data.machine;
	});
	const st = $derived(m.state);
	const status = $derived(st?.status ?? null);

	async function poll(withLogs = false) {
		try {
			const res = await fetch(`/api/staff/machine${withLogs ? '?logs=100' : ''}`, { cache: 'no-store' });
			if (!res.ok) return;
			const next = (await res.json()) as MachineInfo;
			m = withLogs ? next : { ...next, logs: m.logs };
		} catch {
			/* keep the last values */
		}
	}
	onMount(() => {
		const t = setInterval(() => void poll(), 2000);
		return () => clearInterval(t);
	});

	const uptime = (s: number | undefined) => {
		if (s === undefined) return '—';
		const d = Math.floor(s / 86400);
		const h = Math.floor((s % 86400) / 3600);
		const min = Math.floor((s % 3600) / 60);
		return `${d ? `${d}d ` : ''}${h}h ${min}m`;
	};
	const yes = (v: boolean | undefined | null) => (v === undefined || v === null ? '—' : v ? 'Yes' : 'No');
	const itemName = (slot: number) => {
		const it = data.items.find((i) => i.slot === slot);
		return it ? `${slotCode(it)}${it.name ? ` ${it.name}` : ''}` : `slot ${slot}`;
	};
	const LAST: Record<string, string> = {
		ok: 'sold',
		failed: 'motor fault',
		start_failed: 'could not start',
		test_ok: 'test OK',
		test_failed: 'test fault'
	};
	const CUE: Record<string, string> = {
		off: 'Off (not attached)',
		idle: 'Waiting',
		credit: 'Credit in',
		vending: 'Vending',
		fault: 'Fault',
		staff: 'Staff mode'
	};

	const rgb = $derived(m.sim?.leds.rgb ?? m.outputs.leds.rgb);
	const rows = $derived([
		['Machine service', m.daemonConnected ? 'Connected' : 'Not connected', m.daemonConnected],
		['Controller link', st?.connected ? 'Attached' : st?.linkOpen ? 'Port open, not attached' : 'Closed', !!st?.connected],
		['Simulator', m.simulator ? 'Yes (no real machine)' : 'No', null],
		['Door', status ? (status.door_open ? 'Open' : 'Closed') : '—', status ? !status.door_open : null],
		[
			'Accepting bills',
			`${yes(status?.accepting)}${m.outputs.accept === null ? '' : m.outputs.accept ? ' (kiosk: on)' : ' (kiosk: off)'}`,
			status?.accepting ?? null
		],
		['State', status?.state ?? '—', status ? status.state !== 'fault' : null],
		['Credit in machine', status ? peso(status.credit) : '—', null],
		[
			'Last vend',
			status?.last_vend
				? `${itemName(status.last_vend.slot)}${status.last_vend.price ? ` · ${peso(status.last_vend.price)}` : ''} · ${LAST[status.last_vend.result] ?? status.last_vend.result}`
				: 'None',
			status?.last_vend ? status.last_vend.result === 'ok' || status.last_vend.result === 'test_ok' : null
		],
		['Wi-Fi (updates)', status?.wifi ? (status.wifi.connected ? `Connected${status.wifi.ip ? ` · ${status.wifi.ip}` : ''}` : 'Not connected') : '—', null],
		['Buzzer (last)', m.outputs.lastBuzz ? `${m.outputs.lastBuzz.pattern} · ${fmtTime(m.outputs.lastBuzz.ts)}` : 'None yet', null],
		['Firmware', st?.machine?.fw ?? '—', null],
		['Board', st?.machine ? `${st.machine.board} · ${st.machine.name}` : '—', null],
		['Slots', st?.machine ? `${st.machine.rows} × ${st.machine.cols} (${st.machine.slots})` : '—', null],
		['Bill acceptor', st?.machine?.acceptor ?? '—', null],
		['Uptime (at last status)', uptime(status?.uptime), null],
		['Last error', st?.lastError ?? 'None', st ? !st.lastError : null],
		['Bad frames', String(st?.badFrames ?? 0), st ? st.badFrames === 0 : null]
	] as [string, string, boolean | null][]);

	async function backToShop() {
		await staffPost('/api/staff/logout', { reason: 'exit' });
		await goto('/', { replaceState: true, invalidateAll: true });
	}
	async function reloadKiosk() {
		await staffPost('/api/staff/logout', { reason: 'reload' });
		window.location.assign('/');
	}

	// ---------- clear credit (owner/admin) ----------
	const REASONS = ['Refund given', 'Test bills', 'Stuck bill', 'Customer left'];
	let clearing = $state<null | 'ask' | 'confirm'>(null);
	let reason = $state('');
	let clearBusy = $state(false);
	const reasonOk = $derived(reason.trim().length >= 3 && reason.trim().length <= 80);

	async function doClear() {
		clearBusy = true;
		const r = await staffPost('/api/staff/clear-credit', { reason: reason.trim() });
		clearBusy = false;
		clearing = null;
		if (r.ok) toast(`Credit cleared (${peso(Number(r.cleared ?? 0))}).`);
		else toastError(r.message ?? `Could not clear credit (${r.err}).`);
		reason = '';
		await poll();
	}
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-4 wide:max-w-[1600px]">
	<nav class="grid grid-cols-3 gap-2" aria-label="Machine sections">
		{#each TABS as [k, label] (k)}
			<button
				type="button"
				class="flex h-16 items-center justify-center rounded-2xl border-2 px-3 text-xl font-bold {tab === k
					? 'border-gold bg-deep text-gold'
					: 'border-aqua/30 bg-deepest/70 text-aqua-light active:bg-mid/50'}"
				aria-current={tab === k ? 'true' : undefined}
				onclick={() => showTab(k)}
				data-testid="machine-tab-{k}">{label}</button
			>
		{/each}
	</nav>

	{#if tab === 'status'}
	<div class="grid grid-cols-3 gap-3">
		<button type="button" class="h-16 rounded-2xl bg-credit text-xl font-black text-deepest" onclick={backToShop}>Back to shop</button>
		<button type="button" class="h-16 rounded-2xl border-2 border-aqua/50 bg-deep text-xl font-bold text-aqua-light active:bg-mid" onclick={reloadKiosk}>
			Reload kiosk screen
		</button>
		<button type="button" class="h-16 rounded-2xl border-2 border-aqua/50 bg-deep text-xl font-bold text-aqua-light active:bg-mid" onclick={() => poll(true)}>
			Refresh
		</button>
	</div>

	<div class="rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
		<section class="flex flex-col gap-4">
			<div class="flex items-center gap-4 rounded-xl border border-aqua/25 bg-deepest/70 p-3" data-testid="machine-lights">
				<LedDot mode={rgb?.mode ?? 'off'} color={rgb?.color} period={rgb?.period_ms} class="size-12" />
				<div class="min-w-0 flex-1 leading-tight">
					<div class="text-xl font-bold">Light: {CUE[m.outputs.cue] ?? m.outputs.cue}</div>
					<div class="text-base text-aqua-light">
						RGB {rgb ? `${rgb.mode}${rgb.mode === 'off' ? '' : ` ${rgb.color ?? ''}`}` : '—'} · status LED {(m.sim?.leds.status ?? m.outputs.leds.status)?.mode ?? '—'}
						{m.sim ? '(simulator)' : '(last sent)'}
					</div>
				</div>
			</div>

			{#if data.machine.canClearCredit}
				<div class="flex flex-wrap items-center gap-3 rounded-xl border-2 border-coral/40 bg-coral/5 p-3">
					<div class="min-w-0 flex-1">
						<div class="text-xl font-bold">Credit: {status ? peso(status.credit) : '—'}</div>
						<div class="text-base text-muted">{whoMay(canClearCredit)}. Use after giving the money back by hand.</div>
					</div>
					<button
						type="button"
						class="h-16 rounded-2xl border-2 border-coral/70 px-6 text-xl font-black text-coral-ink disabled:opacity-40"
						disabled={!status || status.credit <= 0 || !st?.connected}
						onclick={() => (clearing = 'ask')}>Clear credit</button
					>
				</div>
			{/if}

			<div>
				<h2 class="mb-2 font-display text-2xl font-black">Machine</h2>
				<dl class="grid grid-cols-[auto_1fr] gap-x-6 text-lg">
					{#each rows as [k, v, good] (k)}
						<dt class="border-t border-aqua/15 py-1.5 text-aqua-light">{k}</dt>
						<dd
							class="border-t border-aqua/15 py-1.5 font-bold break-words {good === false
								? 'text-coral-ink'
								: good === true
									? 'text-credit'
									: ''}"
						>
							{v}
						</dd>
					{/each}
				</dl>
			</div>
		</section>
	</div>
	{:else if tab === 'log'}
	<section class="flex min-h-0 flex-col rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
		<div class="mb-2 flex items-center gap-3"><h2 class="flex-1 font-display text-2xl font-black">Controller log <span class="text-lg text-muted">(last {m.logs?.length ?? 0})</span></h2>
			<button type="button" class="h-14 rounded-xl border-2 border-aqua/50 bg-deepest px-5 text-lg font-bold text-aqua-light active:bg-mid" onclick={() => poll(true)}>Refresh</button>
		</div>
		{#if !m.logs}
			<p class="text-lg text-muted">Log not available (machine service not connected).</p>
		{:else if m.logs.length === 0}
			<p class="text-lg text-muted">No log lines yet.</p>
		{:else}
			<ScrollArea class="max-h-[70vh] rounded-xl bg-deepest wide:max-h-[calc(100vh-22rem)]" scrollClass="p-3" startAtEnd>
				<pre class="font-mono text-sm leading-relaxed whitespace-pre-wrap text-aqua-light">{#each m.logs as l, i (i)}<span class="text-muted">{new Date(l.ts).toLocaleTimeString('en-PH')}</span>  {l.text}
{/each}</pre>
			</ScrollArea>
		{/if}
	</section>
	{/if}

	<!-- Stays mounted on the other tabs: a running test keeps polling, staff mode awake, and the end toast. -->
	<div class={tab === 'motors' ? '' : 'hidden'}>
		<MotorsPanel initial={data.motors} />
	</div>
</div>

{#if clearing}
	<div {@attach portal} class="fixed inset-0 z-50 grid place-items-center bg-deepest/85 p-6" role="dialog" aria-modal="true" aria-label="Clear credit">
		<div class="flex w-full max-w-xl flex-col gap-4 rounded-3xl border-2 border-coral/70 bg-deep p-6">
			{#if clearing === 'ask'}
				<p class="font-display text-3xl font-black">Clear {status ? peso(status.credit) : ''} credit</p>
				<p class="text-lg text-aqua-light">Why? This goes to the audit log with your name.</p>
				<div class="grid grid-cols-2 gap-2">
					{#each REASONS as r (r)}
						<button
							type="button"
							class="h-14 rounded-xl border-2 text-lg font-bold {reason === r ? 'border-gold bg-gold/20 text-gold' : 'border-aqua/30 text-aqua-light'}"
							onclick={() => (reason = r)}>{r}</button
						>
					{/each}
				</div>
				<input class="h-16 rounded-xl border-2 border-aqua/40 bg-deepest px-4 text-xl text-white" maxlength="80" placeholder="Reason" bind:value={reason} aria-label="Reason" />
				<div class="grid grid-cols-2 gap-3">
					<button type="button" class="h-16 rounded-2xl border-2 border-aqua/50 bg-deepest text-xl font-bold text-aqua-light" onclick={() => (clearing = null)}>Cancel</button>
					<button type="button" class="h-16 rounded-2xl bg-coral text-xl font-black text-coral-on disabled:opacity-40" disabled={!reasonOk} onclick={() => (clearing = 'confirm')}>Next</button>
				</div>
			{:else}
				<p class="font-display text-3xl font-black">Clear the credit now?</p>
				<p class="text-xl text-aqua-light">
					{status ? peso(status.credit) : ''} will be removed from the machine. Reason: <span class="font-bold text-white">{reason.trim()}</span>
				</p>
				<div class="grid grid-cols-2 gap-3">
					<button type="button" class="h-16 rounded-2xl border-2 border-aqua/50 bg-deepest text-xl font-bold text-aqua-light" disabled={clearBusy} onclick={() => (clearing = 'ask')}>Back</button>
					<button type="button" class="h-16 rounded-2xl bg-coral text-xl font-black text-coral-on disabled:opacity-40" disabled={clearBusy} onclick={doClear}>
						{clearBusy ? 'Clearing…' : 'Clear credit'}
					</button>
				</div>
			{/if}
		</div>
	</div>
{/if}
