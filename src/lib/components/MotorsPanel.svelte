<!--
	Staff → Machine → Motors: every motor by row (A1…), coloured by its last result
	(green OK, red fault, grey never tested). Tap a slot for its detail and a single test.
	Test row / Test all run on the server one motor at a time (progress polled here, Stop after
	the current motor). Passed tests with stock take one item off (it dropped).
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { portal } from '#lib/portal.ts';
	import { fmtTime, staffPost } from '#lib/staff-client.ts';
	import { staffLeave } from '#lib/staff-leave.svelte.ts';
	import { toast, toastError } from '#lib/toast.svelte.ts';
	import type { Item, MotorJob, MotorsInfo, MotorTestResult } from '#lib/types.ts';

	let { initial }: { initial: MotorsInfo } = $props();

	// svelte-ignore state_referenced_locally
	let info = $state<MotorsInfo>(initial);
	let detail = $state<number | null>(null);
	let ask = $state<{ scope: 'all' | 'row'; row: number | null } | null>(null);
	let posting = $state(false);
	/** Slot of a single test this page is waiting for. */
	let single = $state<number | null>(null);

	const letter = (row: number) => String.fromCharCode(64 + row);
	const code = (slot: number) => `${letter(Math.floor((slot - 1) / info.cols) + 1)}${((slot - 1) % info.cols) + 1}`;
	const bySlot = $derived(new Map(info.items.map((i) => [i.slot, i])));
	const job = $derived(info.job);
	const active = $derived(!!job && (job.state === 'running' || job.state === 'stopping'));
	const busy = $derived(active || info.testing !== null || single !== null || posting);

	/** Grid rows: [row, slots[]] over the machine layout. */
	const grid = $derived(
		Array.from({ length: info.rows }, (_, r) => [r + 1, Array.from({ length: info.cols }, (_, c) => r * info.cols + c + 1)] as const)
	);
	const all = $derived(grid.flatMap(([, s]) => s));
	const health = (slot: number) => bySlot.get(slot)?.health ?? null;
	const counts = $derived.by(() => {
		let ok = 0;
		let fault = 0;
		for (const s of all) {
			const h = health(s);
			if (h?.status === 'ok') ok++;
			else if (h?.status === 'fault') fault++;
		}
		return { ok, fault, untested: all.length - ok - fault };
	});
	const faults = $derived(all.filter((s) => health(s)?.status === 'fault'));
	/** Slots with stock in a scope: a passed test drops one of their items. */
	const stocked = (slots: readonly number[]) => slots.filter((s) => (bySlot.get(s)?.stock ?? 0) > 0).length;
	const scopeSlots = (a: { scope: 'all' | 'row'; row: number | null }) => (a.scope === 'all' ? all : (grid[(a.row ?? 1) - 1]?.[1] ?? []));

	// ---------- polling: fast while a run or test is going ----------
	let lastPoll = 0;
	async function poll() {
		lastPoll = Date.now();
		try {
			const res = await fetch('/api/staff/motors', { cache: 'no-store' });
			if (!res.ok) return;
			apply((await res.json()) as MotorsInfo);
		} catch {
			/* keep the last values */
		}
	}
	onMount(() => {
		const t = setInterval(() => {
			const fast = active || info.testing !== null;
			if (fast || Date.now() - lastPoll >= 4000) void poll();
		}, 700);
		return () => {
			clearInterval(t);
			staffLeave.keepAwake = false;
		};
	});

	// Keep staff mode up while a run is going (no idle exit to the shop).
	$effect(() => {
		staffLeave.keepAwake = active;
	});

	/** New server state; toast when a run we saw running has ended. */
	function apply(next: MotorsInfo) {
		const before = info.job;
		info = next;
		const now = next.job;
		if (before && now && before.id === now.id && (before.state === 'running' || before.state === 'stopping') && (now.state === 'done' || now.state === 'stopped')) {
			announce(now);
		}
	}

	function runLabel(j: MotorJob) {
		return j.scope === 'all' ? 'Test all' : `Test row ${letter(j.row ?? 0)}`;
	}
	const END: Record<string, string> = {
		stop: 'stopped',
		staff_left: 'stopped (staff mode ended)',
		not_connected: 'stopped (machine not connected)',
		error: 'stopped (error)'
	};
	function summary(j: MotorJob) {
		return `${j.ok} OK · ${j.faults} fault${j.faults === 1 ? '' : 's'}${j.skipped ? ` · ${j.skipped} not run` : ''}`;
	}
	function announce(j: MotorJob) {
		const how = j.state === 'done' ? 'done' : (END[j.endReason ?? ''] ?? 'stopped');
		const text = `${runLabel(j)} ${how}: ${summary(j)}`;
		if (j.faults > 0 || j.state !== 'done') toast(text, { ok: j.faults === 0, ms: 6000 });
		else toast(text);
	}

	async function startRun() {
		const a = ask;
		ask = null;
		if (!a || busy) return;
		posting = true;
		const r = await staffPost('/api/staff/motors', { action: 'run', scope: a.scope, ...(a.row ? { row: a.row } : {}) });
		posting = false;
		if (!r.ok) {
			toastError(r.err === 'job_running' ? 'A test run is already going.' : r.err === 'busy' ? 'A motor is being tested. Try again in a moment.' : `Could not start (${r.err}).`);
			return;
		}
		apply(r as unknown as MotorsInfo);
	}

	async function stop() {
		const r = await staffPost('/api/staff/motors', { action: 'stop' });
		if (r.ok) apply(r as unknown as MotorsInfo);
	}

	async function testOne(slot: number) {
		if (busy) return;
		single = slot;
		const r = (await staffPost('/api/staff/test-motor', { slot })) as unknown as MotorTestResult & { items?: Item[]; err?: string };
		single = null;
		if (Array.isArray(r.items)) info = { ...info, items: r.items };
		const c = code(slot);
		if (r.ok) toast(`${c}: motor OK${r.stock ? ` · stock ${r.stock[0]} → ${r.stock[1]}` : ''}`);
		else if (r.reason) toastError(`${c}: ${r.reason}. Out of order until a test passes.`);
		else toastError(`${c}: not tested (${errText(r.err)})`);
		void poll();
	}

	function errText(err: string | undefined) {
		switch (err) {
			case 'busy':
				return 'machine busy, try again';
			case 'job_running':
				return 'a test run is going';
			case 'timeout':
				return 'no answer from the machine';
			case 'not_connected':
				return 'machine not connected';
			default:
				return err ?? 'error';
		}
	}

	const cellCls = (slot: number) => {
		const h = health(slot);
		const now = job?.current === slot || info.testing === slot || single === slot;
		const base = h?.status === 'ok' ? 'border-credit/70 bg-credit/15 text-credit' : h?.status === 'fault' ? 'border-coral bg-coral/25 text-coral-ink' : 'border-aqua/20 bg-deepest/60 text-muted';
		return `${base} ${now ? 'ring-4 ring-gold animate-pulse' : ''}`;
	};
	const shortTime = (ts: number) => new Date(ts).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
	const by = (h: NonNullable<Item['health']>) => (h.source === 'vend' ? 'customer vend' : `test${h.by ? ` by ${h.by}` : ''}`);
	const detailItem = $derived(detail === null ? null : (bySlot.get(detail) ?? null));
	const detailHealth = $derived(detail === null ? null : health(detail));
</script>

<div class="flex flex-col gap-4" data-testid="motors">
	<section class="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-gold/50 bg-deep/90 p-4">
		<div class="min-w-0 flex-1">
			<p class="font-display text-2xl font-black">Motors</p>
			<p class="text-lg text-aqua-light" data-testid="motor-counts">
				{all.length} slots · <span class="text-credit">{counts.ok} OK</span> · <span class="text-coral-ink">{counts.fault} fault{counts.fault === 1 ? '' : 's'}</span> ·
				<span class="text-muted">{counts.untested} not tested</span>
			</p>
			<p class="text-base text-muted">Tap a slot to see it or test it. A fault slot is not sold until a test passes.</p>
		</div>
		<button
			type="button"
			class="h-16 rounded-2xl bg-credit px-6 text-xl font-black text-deepest disabled:opacity-40"
			disabled={busy}
			onclick={() => (ask = { scope: 'all', row: null })}
			data-testid="test-all">Test all ({all.length})</button
		>
	</section>

	{#if job}
		<section
			class="flex flex-wrap items-center gap-3 rounded-2xl border-2 p-4 {active ? 'border-gold bg-gold/10' : job.faults ? 'border-coral/60 bg-deep/90' : 'border-credit/50 bg-deep/90'}"
			data-testid="motor-job"
			aria-live="polite"
		>
			<div class="min-w-0 flex-1">
				{#if active}
					<p class="font-display text-2xl font-black text-gold" data-testid="motor-progress">
						{#if job.state === 'stopping'}Stopping after {job.current ? code(job.current) : 'this motor'}…{:else if job.current}Testing {code(job.current)} · {job.done + 1} of {job.total}{:else}Starting…{/if}
					</p>
					<div class="mt-2 h-3 overflow-hidden rounded-full bg-deepest">
						<div class="h-full rounded-full bg-gold transition-[width]" style="width: {Math.round((job.done / job.total) * 100)}%"></div>
					</div>
					<p class="mt-1 text-base text-aqua-light">{runLabel(job)} by {job.startedBy} · {summary(job)} so far. Keep the door open to catch dropped items.</p>
				{:else}
					<p class="text-xl font-bold {job.faults ? 'text-coral-ink' : 'text-credit'}" data-testid="motor-job-result">
						{runLabel(job)} {job.state === 'done' ? 'done' : (END[job.endReason ?? ''] ?? 'stopped')}: {summary(job)}
					</p>
					<p class="text-base text-muted">{job.done} of {job.total} run · {job.startedBy} · {job.finishedAt ? fmtTime(job.finishedAt) : ''}</p>
				{/if}
			</div>
			{#if active}
				<button
					type="button"
					class="h-16 rounded-2xl border-2 border-coral/70 bg-deepest px-8 text-xl font-black text-coral-ink disabled:opacity-40"
					disabled={job.state === 'stopping'}
					onclick={stop}
					data-testid="motor-stop">{job.state === 'stopping' ? 'Stopping…' : 'Stop'}</button
				>
			{/if}
		</section>
	{/if}

	<section class="flex flex-col gap-2 rounded-2xl border-2 border-aqua/30 bg-deep/90 p-3">
		{#each grid as [row, slots] (row)}
			<div class="flex items-stretch gap-2">
				<button
					type="button"
					class="flex w-24 shrink-0 flex-col items-center justify-center rounded-xl border-2 border-gold/50 bg-deepest leading-tight text-gold active:bg-mid/50 disabled:opacity-40"
					disabled={busy}
					onclick={() => (ask = { scope: 'row', row })}
					aria-label="Test row {letter(row)}"
					data-testid="test-row-{letter(row)}"
				>
					<span class="font-display text-2xl font-black">{letter(row)}</span>
					<span class="text-sm font-bold">Test row</span>
				</button>
				<div class="grid flex-1 gap-1.5" style="grid-template-columns: repeat({info.cols}, minmax(0, 1fr))">
					{#each slots as slot (slot)}
						{@const h = health(slot)}
						<button
							type="button"
							class="flex min-h-16 flex-col items-center justify-center rounded-lg border-2 px-0.5 py-1 leading-tight {cellCls(slot)}"
							onclick={() => (detail = slot)}
							aria-label="{code(slot)}: {h ? (h.status === 'ok' ? 'OK' : `fault, ${h.reason ?? ''}`) : 'not tested'}"
							title={h?.reason ?? ''}
							data-testid="motor-{slot}"
							data-status={h?.status ?? 'untested'}
						>
							<span class="text-lg font-black tabular-nums">{code(slot)}</span>
							<span class="text-xs font-bold uppercase">{h ? (h.status === 'ok' ? 'OK' : 'Fault') : '—'}</span>
							{#if h}<span class="text-[0.65rem] opacity-80 tabular-nums">{shortTime(h.at)}</span>{/if}
						</button>
					{/each}
				</div>
			</div>
		{/each}
		<p class="flex flex-wrap gap-x-5 gap-y-1 pt-1 text-base text-muted">
			<span><span class="inline-block size-3 rounded-sm bg-credit"></span> OK</span>
			<span><span class="inline-block size-3 rounded-sm bg-coral"></span> Fault (not sold)</span>
			<span><span class="inline-block size-3 rounded-sm bg-aqua/30"></span> Not tested</span>
			<span>Every motor turns in a run, also empty and off-sale slots.</span>
		</p>
	</section>

	{#if faults.length}
		<section class="flex flex-col gap-1 rounded-2xl border-2 border-coral/60 bg-deep/90 p-4" data-testid="motor-faults">
			<h2 class="font-display text-xl font-black text-coral-ink">Out of order ({faults.length})</h2>
			{#each faults as slot (slot)}
				{@const h = health(slot)!}
				{@const it = bySlot.get(slot)}
				<button type="button" class="flex flex-wrap items-baseline gap-x-3 border-t border-aqua/15 py-2 text-left text-lg" onclick={() => (detail = slot)}>
					<span class="font-black text-coral-ink">{code(slot)}</span>
					<span class="font-bold">{h.reason ?? 'Motor fault'}</span>
					<span class="text-muted">{it?.name || 'no product'} · {by(h)} · {fmtTime(h.at)}</span>
				</button>
			{/each}
		</section>
	{/if}
</div>

{#if detail !== null}
	{@const h = detailHealth}
	{@const it = detailItem}
	<div {@attach portal} class="fixed inset-0 z-50 grid place-items-center bg-deepest/85 p-6" role="dialog" aria-modal="true" aria-label="Slot {code(detail)}">
		<div class="flex w-full max-w-lg flex-col gap-4 rounded-3xl border-2 bg-deep p-6 {h?.status === 'fault' ? 'border-coral/70' : 'border-gold/60'}" data-testid="motor-detail">
			<div class="flex items-baseline gap-3">
				<span class="rounded-lg bg-deepest px-2 py-0.5 font-display text-3xl font-black text-aqua-light">{code(detail)}</span>
				<span class="min-w-0 flex-1 truncate text-2xl font-bold">{it?.name || 'No product'}</span>
			</div>
			<div class="rounded-xl border border-aqua/25 bg-deepest/70 p-3 text-lg">
				{#if !h}
					<p class="font-bold text-muted">Not tested yet</p>
				{:else if h.status === 'ok'}
					<p class="font-bold text-credit">Motor OK</p>
				{:else}
					<p class="font-bold text-coral-ink">Fault: {h.reason ?? 'motor fault'}</p>
					<p class="text-base text-aqua-light">Out of order: customers cannot buy it until a test passes.</p>
				{/if}
				{#if h}<p class="text-base text-muted">Last result: {by(h)} · {fmtTime(h.at)}</p>{/if}
				{#if it?.name}<p class="text-base text-muted">Stock {it.stock}/{it.maxStock}{it.stock > 0 ? ' · a passed test drops one item' : ''}</p>{/if}
			</div>
			<div class="grid grid-cols-2 gap-3">
				<button type="button" class="h-16 rounded-2xl border-2 border-aqua/50 bg-deepest text-xl font-bold text-aqua-light" onclick={() => (detail = null)}>Close</button>
				<button
					type="button"
					class="h-16 rounded-2xl bg-credit text-xl font-black text-deepest disabled:opacity-40"
					disabled={busy}
					onclick={() => testOne(detail!)}
					data-testid="motor-detail-test">{single === detail ? 'Testing…' : `Test ${code(detail)}`}</button
				>
			</div>
		</div>
	</div>
{/if}

{#if ask}
	{@const slots = scopeSlots(ask)}
	{@const n = stocked(slots)}
	<div {@attach portal} class="fixed inset-0 z-50 grid place-items-center bg-deepest/85 p-6" role="alertdialog" aria-modal="true" aria-label="Start motor test?">
		<div class="flex w-full max-w-xl flex-col gap-5 rounded-3xl border-2 border-gold/70 bg-deep p-8 text-center" data-testid="motor-confirm">
			<p class="font-display text-4xl font-black">
				{ask.scope === 'all' ? `Test all ${slots.length} motors?` : `Test row ${letter(ask.row ?? 0)} (${slots.length} motors)?`}
			</p>
			<p class="text-xl text-aqua-light">
				Slots with products will drop an item{n ? ` (${n} slot${n === 1 ? '' : 's'} with stock here)` : ''}. Open the door to catch them.
			</p>
			<p class="text-lg text-muted">Every motor turns, one at a time, also empty and off-sale slots. Customers cannot buy until it ends.</p>
			<div class="grid grid-cols-2 gap-3">
				<button type="button" class="h-16 rounded-2xl border-2 border-aqua/50 bg-deepest text-xl font-bold text-aqua-light" onclick={() => (ask = null)}>Cancel</button>
				<button type="button" class="h-16 rounded-2xl bg-credit text-xl font-black text-deepest" onclick={startRun} data-testid="motor-confirm-start">Start test</button>
			</div>
		</div>
	</div>
{/if}
