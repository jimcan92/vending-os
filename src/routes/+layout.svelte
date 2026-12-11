<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { brand, brandCss } from '#lib/brand.ts';
	import { live } from '#lib/live.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	const block = (e: Event) => e.preventDefault();
	// Block pinch and ctrl+wheel zoom.
	const blockZoomWheel = (e: WheelEvent) => {
		if (e.ctrlKey) e.preventDefault();
	};
	const blockMultiTouch = (e: TouchEvent) => {
		if (e.touches.length > 1) e.preventDefault();
	};
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<meta name="theme-color" content={brand.colors.deep} />
	<link rel="preload" as="image" href={brand.background} />
	<title>{live.settings.business.name}</title>
	{@html `<style>${brandCss}</style>`}
</svelte:head>

<svelte:window
	oncontextmenu={block}
	ondragstart={block}
	onwheel={blockZoomWheel}
	ontouchmove={blockMultiTouch}
/>

{@render children()}
