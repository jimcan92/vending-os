<script lang="ts">
	import { kiosk } from '#lib/kiosk.svelte.ts';
	import { live } from '#lib/live.svelte.ts';
	import { peso } from '#lib/format.ts';
	import BrandBadge from './BrandBadge.svelte';
</script>

<div class="grid h-full place-items-center p-6">
	<div
		class="flex w-full max-w-3xl flex-col items-center gap-5 rounded-[2rem] border-2 border-aqua/40 bg-deep/92 px-6 py-10 text-center shadow-2xl shadow-deepest/50"
	>
		<BrandBadge class="size-40 lg:size-48" />
		<h1 class="font-display text-5xl font-black">We'll be right back</h1>
		<p class="max-w-2xl text-2xl font-semibold text-aqua-light">
			The machine is taking a short break. Please do not insert bills right now.
		</p>
		{#if kiosk.credit > 0}
			<p class="rounded-2xl border-2 border-credit/60 bg-credit/10 px-6 py-4 text-2xl font-bold">
				Your <span class="font-display font-black text-credit">{peso(kiosk.credit)}</span> credit is kept.
			</p>
		{/if}
		<p class="flex items-center gap-3 text-lg text-muted">
			<span class="size-3 rounded-full bg-gold motion-safe:animate-pulse"></span>
			Reconnecting… · {live.settings.business.name}
		</p>
	</div>
</div>
