<!--
	A vertical scroll area with the kiosk's scroll feel:
	- soft edge fades (a mask, so it never paints over content colours) and a small chevron where
	  there is more to see; both fade out at the ends. The chevrons sit on the frame's edge (half
	  outside), so they never cover content, and they never catch taps.
	- rubber-band bounce at the ends (scroll-feel.ts).
	`class` styles the frame (background, border, radius, size); `scrollClass` the scrolling box
	(padding). The bounce moves the first child, so give one root element as content.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import ChevronUp from '@lucide/svelte/icons/chevron-up';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { scrollFeel } from '#lib/scroll-feel.ts';

	let {
		class: klass = '',
		scrollClass = '',
		startAtEnd = false,
		tag = 'div',
		children
	}: { class?: string; scrollClass?: string; startAtEnd?: boolean; tag?: 'div' | 'main'; children: Snippet } = $props();

	let el = $state<HTMLElement | null>(null);
	let up = $state(false);
	let down = $state(false);
	// A box with nothing to scroll must let the gesture chain to the area around it.
	let canScroll = $state(true);

	let frame = 0;
	function update() {
		if (frame) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			if (!el) return;
			up = el.scrollTop > 2;
			down = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
			canScroll = el.scrollHeight > el.clientHeight + 1;
		});
	}

	$effect(() => {
		const node = el;
		if (!node) return;
		if (startAtEnd) node.scrollTop = node.scrollHeight;
		// Size of the box and of its content (content changes: catalog loads, page changes).
		const ro = new ResizeObserver(update);
		const watch = () => {
			ro.disconnect();
			ro.observe(node);
			for (const c of node.children) ro.observe(c);
			update();
		};
		const mo = new MutationObserver(watch);
		mo.observe(node, { childList: true });
		watch();
		return () => {
			ro.disconnect();
			mo.disconnect();
			if (frame) cancelAnimationFrame(frame);
			frame = 0;
		};
	});
</script>

<div class="relative flex min-h-0 flex-col {klass}">
	<svelte:element
		this={tag}
		bind:this={el}
		class="scroll-area min-h-0 flex-1 touch-pan-y overflow-y-auto rounded-[inherit] {canScroll ? 'overscroll-none' : ''} {scrollClass}"
		class:fade-top={up}
		class:fade-bottom={down}
		onscroll={update}
		{@attach scrollFeel()}
	>
		{@render children()}
	</svelte:element>
	<span class="scroll-hint -top-3 {up ? 'opacity-100' : 'opacity-0'}" aria-hidden="true"><ChevronUp class="size-5" /></span>
	<span class="scroll-hint -bottom-3 {down ? 'opacity-100' : 'opacity-0'}" aria-hidden="true"><ChevronDown class="size-5" /></span>
</div>

<style>
	.scroll-hint {
		position: absolute;
		left: 50%;
		z-index: 5;
		display: grid;
		place-items: center;
		width: 2.75rem;
		height: 1.5rem;
		translate: -50% 0;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--brand-aqua) 35%, transparent);
		background: color-mix(in srgb, var(--brand-deepest) 85%, transparent);
		color: color-mix(in srgb, var(--brand-aqua-light) 80%, transparent);
		pointer-events: none;
		transition: opacity 250ms ease;
	}
</style>
