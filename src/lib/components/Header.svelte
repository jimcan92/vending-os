<script lang="ts">
	import { onMount } from 'svelte';
	import { live } from '#lib/live.svelte.ts';
	import { staffEntry } from '#lib/staff-entry.svelte.ts';
	import BrandBadge from './BrandBadge.svelte';
	import SimToggle from './SimToggle.svelte';
	import { kiosk } from '#lib/kiosk.svelte.ts';

	let now = $state(new Date());
	onMount(() => {
		const t = setInterval(() => (now = new Date()), 1000);
		return () => clearInterval(t);
	});
	const time = $derived(now.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }));
	const biz = $derived(live.settings.business);
</script>

<header class="header flex shrink-0 items-center gap-4 border-b-2 border-aqua/30 bg-deep/85 px-4 sm:px-6">
	<!-- Logo and clock are also the hidden staff entry (see staff-entry.svelte.ts); they look and act inert. -->
	<button
		type="button"
		tabindex="-1"
		class="logo shrink-0 cursor-default"
		aria-label="{biz.name} logo"
		onpointerdown={(e) => staffEntry.logoDown(e)}
		onpointermove={(e) => staffEntry.logoMove(e)}
		onpointerup={(e) => staffEntry.logoUp(e)}
		onpointercancel={() => staffEntry.logoCancel()}
		onlostpointercapture={() => staffEntry.logoCancel()}
		ondragstart={(e) => e.preventDefault()}
		oncontextmenu={(e) => e.preventDefault()}
	>
		<BrandBadge class="size-20 [@media(max-height:760px)]:size-15" />
	</button>
	<div class="min-w-0 flex-1 leading-tight">
		<div class="truncate font-display text-xl font-black tracking-tight sm:text-2xl lg:text-3xl">{biz.name}</div>
		<div class="truncate text-lg font-semibold text-aqua-light">{biz.location}</div>
	</div>
	{#if kiosk.simulator && kiosk.daemonConnected}
		<SimToggle />
	{/if}
	<button
		type="button"
		tabindex="-1"
		class="shrink-0 cursor-default font-display text-3xl font-extrabold tabular-nums"
		onclick={() => staffEntry.clockTap()}
	>
		<time>{time}</time>
	</button>
</header>

<style>
	.header {
		height: 6.5rem;
	}
	.logo {
		/* Keep the browser from turning a steady hold into a scroll or a callout. */
		touch-action: none;
		-webkit-touch-callout: none;
		/* A mouse hold would otherwise start a native image drag → pointercancel → reset. */
		-webkit-user-drag: none;
		user-select: none;
		-webkit-user-select: none;
	}
	/* Short landscape screens (1024x600): keep the header compact. */
	@media (max-height: 760px) {
		.header {
			height: 4.75rem;
		}
	}
</style>
