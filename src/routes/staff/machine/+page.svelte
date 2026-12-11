<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { staffPost } from '#lib/staff-client.ts';
	import { peso } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const m = $derived(data.machine);
	const st = $derived(m.state);

	const uptime = (s: number | undefined) => {
		if (s === undefined) return '—';
		const d = Math.floor(s / 86400);
		const h = Math.floor((s % 86400) / 3600);
		const min = Math.floor((s % 3600) / 60);
		return `${d ? `${d}d ` : ''}${h}h ${min}m`;
	};
	const yes = (v: boolean | undefined) => (v === undefined ? '—' : v ? 'Yes' : 'No');

	const rows = $derived([
		['Daemon link', m.daemonConnected ? 'Connected' : 'Not connected', m.daemonConnected],
		['Controller link', st?.connected ? 'Attached' : st?.linkOpen ? 'Port open, not attached' : 'Closed', !!st?.connected],
		['Simulator', m.simulator ? 'Yes (no real machine)' : 'No', null],
		['Firmware', st?.machine?.fw ?? '—', null],
		['Board', st?.machine ? `${st.machine.board} · ${st.machine.name}` : '—', null],
		['Slots', st?.machine ? `${st.machine.rows} × ${st.machine.cols}, max stock ${st.machine.max_stock}` : '—', null],
		['Bill acceptor', st?.machine?.acceptor ?? '—', null],
		['Accepting bills', yes(st?.status?.accepting), st?.status?.accepting ?? null],
		['Host required', yes(st?.status?.host_required), null],
		['Test mode', yes(st?.status?.test_mode), st?.status ? !st.status.test_mode : null],
		['State', st?.status?.state ?? '—', st?.status ? st.status.state !== 'fault' : null],
		['Credit in machine', st?.status ? peso(st.status.credit) : '—', null],
		['Uptime (at last status)', uptime(st?.status?.uptime), null],
		['Last error', st?.lastError ?? 'None', st ? !st.lastError : null],
		['Bad frames', String(st?.badFrames ?? 0), st ? st.badFrames === 0 : null]
	] as [string, string, boolean | null][]);

	// Newest log lines are at the bottom: start scrolled there.
	function scrollEnd(node: HTMLElement) {
		node.scrollTop = node.scrollHeight;
	}

	async function backToShop() {
		await staffPost('/api/staff/logout', { reason: 'exit' });
		await goto('/', { replaceState: true, invalidateAll: true });
	}
	async function reloadKiosk() {
		await staffPost('/api/staff/logout', { reason: 'reload' });
		window.location.assign('/');
	}
</script>

<!-- Wide screens: status left, log right; the page fits the screen and the log scrolls inside. -->
<div class="mx-auto flex w-full max-w-5xl flex-col gap-4 wide:grid wide:h-full wide:max-w-[1600px] wide:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] wide:grid-rows-[auto_minmax(0,1fr)]">
	<div class="grid grid-cols-3 gap-3 wide:col-span-2">
		<button type="button" class="h-16 rounded-2xl bg-credit text-xl font-black text-deepest" onclick={backToShop}>Back to shop</button>
		<button type="button" class="h-16 rounded-2xl border-2 border-aqua/50 bg-deep text-xl font-bold text-aqua-light active:bg-mid" onclick={reloadKiosk}>
			Reload kiosk screen
		</button>
		<button type="button" class="h-16 rounded-2xl border-2 border-aqua/50 bg-deep text-xl font-bold text-aqua-light active:bg-mid" onclick={() => invalidateAll()}>
			Refresh
		</button>
	</div>

	<section class="min-h-0 rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4 wide:touch-pan-y wide:overflow-y-auto">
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
	</section>

	<section class="flex min-h-0 flex-col rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
		<h2 class="mb-2 font-display text-2xl font-black">Controller log <span class="text-lg text-muted">(last {m.logs?.length ?? 0})</span></h2>
		{#if !m.logs}
			<p class="text-lg text-muted">Log not available (daemon not connected).</p>
		{:else if m.logs.length === 0}
			<p class="text-lg text-muted">No log lines yet.</p>
		{:else}
			<pre use:scrollEnd class="max-h-[60vh] min-h-0 touch-pan-y overflow-auto rounded-xl wide:max-h-none wide:flex-1 bg-deepest p-3 font-mono text-sm leading-relaxed whitespace-pre-wrap text-aqua-light">{#each m.logs as l, i (i)}<span class="text-muted">{new Date(l.ts).toLocaleTimeString('en-PH')}</span>  {l.text}
{/each}</pre>
		{/if}
	</section>
</div>
