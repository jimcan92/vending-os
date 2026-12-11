<script lang="ts">
	import { onMount } from 'svelte';
	import { fade } from 'svelte/transition';
	import { brand } from '#lib/brand.ts';
	import { live } from '#lib/live.svelte.ts';
	import { applyAdSettings } from '#lib/settings.ts';
	import { billList } from '#lib/format.ts';
	import { adSource, parseManifest, type Ad } from '#lib/ads.ts';
	import BrandBadge from './BrandBadge.svelte';

	const DEFAULT_MS = 8000;

	let manifest = $state<Ad[]>([]);
	let broken = $state(false);
	// Staff Settings can disable or reorder ads.
	const ads = $derived(broken ? [] : applyAdSettings(manifest, live.settings.ads));
	let index = $state(0);
	let failed = $state(false);
	let timer: ReturnType<typeof setTimeout> | null = null;

	const current = $derived(ads.length ? ads[index % ads.length] : null);

	// Pick the portrait or landscape version by the screen's shape; follows resizes live.
	let landscape = $state(false);
	const url = $derived(current ? adSource(current, landscape) : null);
	$effect(() => {
		const mq = window.matchMedia('(orientation: landscape)');
		landscape = mq.matches;
		const on = (e: MediaQueryListEvent) => (landscape = e.matches);
		mq.addEventListener('change', on);
		return () => mq.removeEventListener('change', on);
	});

	let errors = 0;
	function onError() {
		// Every ad broken: stop cycling and show the built-in text slide.
		if (++errors >= ads.length) {
			broken = true;
			failed = true;
			return;
		}
		next();
	}

	function next() {
		if (timer) clearTimeout(timer);
		timer = null;
		if (ads.length) index = (index + 1) % ads.length;
	}

	// Images advance on a timer; videos advance on `ended` (with a long safety timer).
	$effect(() => {
		const ad = current;
		if (!ad) return;
		const ms = ad.type === 'video' ? (ad.durationMs ?? 120_000) : (ad.durationMs ?? DEFAULT_MS);
		timer = setTimeout(next, ms);
		return () => {
			if (timer) clearTimeout(timer);
		};
	});

	onMount(async () => {
		try {
			const res = await fetch(brand.ads, { cache: 'no-cache' });
			if (!res.ok) throw new Error(String(res.status));
			const list = (await res.json()) as unknown;
			if (!Array.isArray(list)) throw new Error('bad manifest');
			manifest = parseManifest(list);
		} catch {
			failed = true;
		}
	});
</script>

<div class="relative h-full w-full">
	{#if current && url}
		{#key `${index}:${url}`}
			<!-- Always edge to edge: a source in the other orientation is cropped from the centre. -->
			<div class="absolute inset-0" transition:fade={{ duration: 800 }}>
				{#if current.type === 'video'}
					<video
						src={url}
						class="h-full w-full object-cover"
						autoplay
						muted
						playsinline
						onended={() => {
							errors = 0;
							next();
						}}
						onerror={onError}
					></video>
				{:else}
					<img
						src={url}
						alt=""
						class="h-full w-full object-cover"
						onload={() => (errors = 0)}
						onerror={onError}
					/>
				{/if}
			</div>
		{/key}
	{:else if failed || ads.length === 0}
		<div class="grid h-full place-items-center p-6 text-center">
			<div class="flex flex-col items-center gap-6">
				<BrandBadge class="size-48" />
				<p class="font-display text-6xl font-black">Ice-cold drinks &amp; snacks</p>
				<p class="text-3xl font-bold text-gold">We take {billList()} bills</p>
			</div>
		</div>
	{/if}

	<div
		class="absolute inset-x-0 bottom-0 flex h-24 items-center justify-center border-t-2 border-aqua/40 bg-deep/90 font-display text-4xl font-black tracking-wide text-white"
	>
		<span class="motion-safe:animate-pulse">Tap anywhere to start</span>
	</div>
</div>
