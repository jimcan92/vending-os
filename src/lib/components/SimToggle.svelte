<script lang="ts">
	import { kiosk } from '#lib/kiosk.svelte.ts';
	import LedDot from './LedDot.svelte';

	const rgb = $derived(kiosk.sim?.leds.rgb ?? null);
</script>

<!-- Dev only. The toggle sits in the shop header (never over text); the panel opens below it. -->
<button
	type="button"
	class="relative size-16 shrink-0 rounded-full border-2 border-gold bg-deepest text-lg font-black text-gold shadow-xl [@media(max-height:760px)]:size-14"
	aria-expanded={kiosk.simOpen}
	onclick={() => (kiosk.simOpen = !kiosk.simOpen)}
>
	SIM
	{#if rgb}
		<span aria-hidden="true" class="absolute -right-1 -top-1 flex">
			<LedDot mode={rgb.mode} color={rgb.color} period={rgb.period_ms} class="size-5" />
		</span>
	{/if}
</button>

