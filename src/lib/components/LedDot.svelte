<script lang="ts">
	import type { LedMode } from '#lib/types.ts';

	// A drawing of an LED: colour, on/off, blinking or pulsing at its period.
	let {
		mode,
		color = '#FFFFFF',
		period = 1000,
		class: klass = ''
	}: { mode: LedMode; color?: string; period?: number; class?: string } = $props();
</script>

<span
	class="led {mode} inline-block shrink-0 rounded-full border-2 border-white/25 {klass}"
	style="--c: {mode === 'off' ? '#1b2a33' : color}; --p: {period}ms"
	role="img"
	aria-label="LED {mode}{mode === 'off' ? '' : ` ${color}`}"
></span>

<style>
	.led {
		background: var(--c);
		box-shadow: 0 0 0.9em 0.1em color-mix(in srgb, var(--c) 70%, transparent);
	}
	.led.off {
		box-shadow: none;
	}
	.led.blink {
		animation: blink var(--p) steps(1, end) infinite;
	}
	.led.pulse {
		animation: pulse var(--p) ease-in-out infinite;
	}
	@keyframes blink {
		50% {
			background: #1b2a33;
			box-shadow: none;
		}
	}
	@keyframes pulse {
		50% {
			opacity: 0.25;
		}
	}
</style>
