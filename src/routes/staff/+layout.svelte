<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import LogOut from '@lucide/svelte/icons/log-out';
	import BrandBadge from '#lib/components/BrandBadge.svelte';
	import { staffPost } from '#lib/staff-client.ts';
	import { setLiveSettings } from '#lib/live.svelte.ts';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	// Currency etc. for formatting; refreshed whenever the layout data reloads.
	$effect.pre(() => setLiveSettings(data.settings));

	/** Staff UI goes back to the customer screen after this long without a touch. */
	const IDLE_MS = 60_000;
	const WARN_MS = 10_000;
	const PING_EVERY_MS = 30_000;
	/** Door sessions end when the door closes; check this often so the screen follows. */
	const DOOR_CHECK_MS = 2_000;

	let lastTouch = Date.now();
	let lastPing = Date.now();
	let left = $state<number | null>(null);
	let exiting = false;

	const tabs = $derived(
		[
			{ href: '/staff', label: 'Sales' },
			{ href: '/staff/stock', label: 'Stock' },
			{ href: '/staff/machine', label: 'Machine' },
			{ href: '/staff/settings', label: 'Settings' },
			...(data.staff.role === 'owner' ? [{ href: '/staff/accounts', label: 'Staff' }] : [])
		]
	);

	async function exit(reason: string) {
		if (exiting) return;
		exiting = true;
		await staffPost('/api/staff/logout', { reason });
		await goto('/', { replaceState: true, invalidateAll: true });
	}

	let swallowUntil = 0;

	function touched() {
		lastTouch = Date.now();
		// The tap that dismisses "Still there?" must not also press what is under it.
		if (left !== null) swallowUntil = lastTouch + 600;
		left = null;
		if (lastTouch - lastPing > PING_EVERY_MS) {
			lastPing = lastTouch;
			// Keeps the 2-minute server session alive while staff are working.
			void staffPost('/api/staff/ping', {}).then((r) => {
				if (!r.ok && r.err === 'not_signed_in') void exit('expired');
			});
		}
	}

	onMount(() => {
		const t = setInterval(() => {
			const idle = Date.now() - lastTouch;
			if (idle >= IDLE_MS) void exit('idle');
			else if (idle >= IDLE_MS - WARN_MS) left = Math.ceil((IDLE_MS - idle) / 1000);
		}, 250);
		// Door session: the server drops it once the daemon reports the door closed.
		const d =
			data.staff.kind === 'door'
				? setInterval(() => {
						void staffPost('/api/staff/ping', {}).then((r) => {
							if (!r.ok && r.err === 'not_signed_in') void exit('door_closed');
						});
					}, DOOR_CHECK_MS)
				: null;
		return () => {
			clearInterval(t);
			if (d) clearInterval(d);
		};
	});

	const active = (href: string) =>
		href === '/staff' ? page.url.pathname === '/staff' : page.url.pathname.startsWith(href);
</script>

<svelte:window
	onpointerdowncapture={touched}
	onclickcapture={(e) => {
		if (Date.now() < swallowUntil) {
			e.stopPropagation();
			e.preventDefault();
		}
	}}
/>

<div class="reef-bg fixed inset-0 flex flex-col">
	<header class="flex shrink-0 items-center gap-4 border-b-2 border-gold/50 bg-deepest/92 px-4 py-3 sm:px-6 [@media(max-height:760px)]:py-1.5">
		<BrandBadge class="size-14 shrink-0 [@media(max-height:760px)]:size-11" />
		<div class="min-w-0 flex-1 leading-tight">
			<div class="font-display text-2xl font-black text-gold">Staff mode</div>
			<div class="truncate text-lg text-aqua-light">
				{data.staff.name}
				<span class="text-muted">· {data.staff.kind === 'door' ? 'door open' : data.staff.role}</span>
			</div>
		</div>
		<button
			type="button"
			class="flex h-16 items-center gap-2 rounded-2xl border-2 border-aqua/50 px-5 text-xl font-bold active:bg-mid/50"
			onclick={() => exit('exit')}
		>
			<LogOut class="size-7" /> Exit
		</button>
	</header>

	<main class="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain bg-deepest/55 p-3 sm:p-4">
		{@render children()}
	</main>

	<nav class="grid shrink-0 border-t-2 border-aqua/40 bg-deepest/95" style="grid-template-columns: repeat({tabs.length}, minmax(0, 1fr))">
		{#each tabs as t (t.href)}
			<a
				href={t.href}
				class="grid h-18 place-items-center text-xl font-bold [@media(max-height:760px)]:h-16 {active(t.href)
					? 'border-t-4 border-gold bg-deep text-gold'
					: 'border-t-4 border-transparent text-aqua-light'}"
				aria-current={active(t.href) ? 'page' : undefined}
				data-sveltekit-replacestate>{t.label}</a
			>
		{/each}
	</nav>
</div>

{#if left !== null}
	<div class="fixed inset-0 z-50 grid place-items-center bg-deepest/85 p-6">
		<div class="flex max-w-lg flex-col items-center gap-5 rounded-3xl border-2 border-gold/70 bg-deep p-8 text-center">
			<p class="font-display text-4xl font-black">Still there?</p>
			<p class="text-2xl text-aqua-light">Going back to the shop in {left} s.</p>
			<button type="button" class="h-20 w-full rounded-2xl bg-credit font-display text-2xl font-black text-deepest">
				I'm still here
			</button>
		</div>
	</div>
{/if}
