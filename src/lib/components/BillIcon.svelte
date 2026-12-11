<script lang="ts">
	import { brand } from '#lib/brand.ts';

	let { value, class: klass = '' }: { value: number; class?: string } = $props();

	// Philippine bill colours, so guests match the icon to the bill in their hand.
	const COLORS: Record<number, string> = {
		20: '#E07A2E',
		50: '#C8413B',
		100: '#7B5CC4',
		200: '#3E9A57',
		500: '#D9A520',
		1000: '#3B6FC4'
	};
	const color = $derived(COLORS[value] ?? brand.colors.mid);
</script>

<svg viewBox="0 0 96 52" class={klass} aria-hidden="true">
	<rect x="1" y="1" width="94" height="50" rx="9" fill={color} />
	<rect x="6" y="6" width="84" height="40" rx="6" fill="none" stroke="#fff" stroke-opacity="0.55" stroke-width="2" />
	<circle cx="72" cy="26" r="11" fill="#fff" fill-opacity="0.22" />
	<text
		x="36"
		y="34"
		text-anchor="middle"
		font-size={value >= 100 ? 22 : 25}
		font-weight="900"
		fill="#fff"
		font-family="var(--font-display)">{value}</text
	>
</svg>
