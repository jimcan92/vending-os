<!-- Full-screen 6-digit PIN pad. Digits are masked; submits on the 6th digit. -->
<script lang="ts">
	import Delete from '@lucide/svelte/icons/delete';
	import { onMount } from 'svelte';

	let {
		title,
		subtitle = '',
		locked = false,
		onsubmit,
		oncancel,
		autoCloseMs = 30_000
	}: {
		title: string;
		subtitle?: string;
		locked?: boolean;
		/** Return an error message to show, or null when done. */
		onsubmit: (pin: string) => Promise<string | null>;
		oncancel: () => void;
		autoCloseMs?: number;
	} = $props();

	const LEN = 6;
	let pin = $state('');
	let busy = $state(false);
	let message = $state<string | null>(null);
	let shake = $state(false);
	let lastTouch = Date.now();

	onMount(() => {
		const t = setInterval(() => {
			if (Date.now() - lastTouch > autoCloseMs) oncancel();
		}, 1000);
		return () => clearInterval(t);
	});

	async function press(d: string) {
		lastTouch = Date.now();
		if (busy || locked || pin.length >= LEN) return;
		message = null;
		pin += d;
		if (pin.length === LEN) {
			busy = true;
			const entered = pin;
			const err = await onsubmit(entered);
			busy = false;
			pin = '';
			if (err) {
				message = err;
				shake = true;
				setTimeout(() => (shake = false), 400);
			}
		}
	}

	function back() {
		lastTouch = Date.now();
		if (!busy) pin = pin.slice(0, -1);
	}

	const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
</script>

<div
	class="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-deepest/95 p-6"
	role="dialog"
	aria-modal="true"
	aria-label={title}
	tabindex="-1"
	onpointerdown={() => (lastTouch = Date.now())}
>
	<div class="text-center">
		<h2 class="font-display text-4xl font-black">{title}</h2>
		{#if subtitle}<p class="mt-2 text-xl text-aqua-light">{subtitle}</p>{/if}
	</div>

	{#if locked}
		<p class="rounded-2xl border-2 border-coral/70 bg-coral/10 px-6 py-4 text-2xl font-bold text-coral-ink" role="alert">
			Try again later.
		</p>
	{:else}
		<div class="flex gap-4 {shake ? 'shake' : ''}" aria-label="{pin.length} of {LEN} digits entered">
			{#each Array(LEN) as _, i (i)}
				<span
					class="size-6 rounded-full border-2 border-aqua {i < pin.length ? 'bg-aqua' : 'bg-transparent'}"
				></span>
			{/each}
		</div>
		<p class="h-8 text-2xl font-bold text-coral-ink" role="alert">{message ?? ''}</p>
	{/if}

	<div class="grid w-full max-w-md grid-cols-3 gap-3">
		{#each keys as k (k)}
			<button
				type="button"
				class="h-20 rounded-2xl border-2 border-aqua/40 bg-deep font-display text-4xl font-black active:bg-mid disabled:opacity-40"
				disabled={busy || locked}
				onclick={() => press(k)}>{k}</button
			>
		{/each}
		<button
			type="button"
			class="h-20 rounded-2xl border-2 border-aqua/40 text-xl font-bold text-aqua-light active:bg-mid/50"
			onclick={oncancel}>Cancel</button
		>
		<button
			type="button"
			class="h-20 rounded-2xl border-2 border-aqua/40 bg-deep font-display text-4xl font-black active:bg-mid disabled:opacity-40"
			disabled={busy || locked}
			onclick={() => press('0')}>0</button
		>
		<button
			type="button"
			class="grid h-20 place-items-center rounded-2xl border-2 border-aqua/40 text-aqua-light active:bg-mid/50 disabled:opacity-40"
			aria-label="Delete digit"
			disabled={busy || locked || pin.length === 0}
			onclick={back}><Delete class="size-9" /></button
		>
	</div>
</div>

<style>
	.shake {
		animation: shake 0.35s ease-in-out;
	}
	@keyframes shake {
		25% {
			transform: translateX(-0.6rem);
		}
		75% {
			transform: translateX(0.6rem);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.shake {
			animation: none;
		}
	}
</style>
