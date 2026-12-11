<script lang="ts">
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import { kiosk } from '#lib/kiosk.svelte.ts';
	import { peso } from '#lib/format.ts';
	import Turtle from './Turtle.svelte';

	const item = $derived(kiosk.vendItem);
	const outcome = $derived(kiosk.view === 'result' ? kiosk.outcome : null);
</script>

<div class="grid h-full place-items-center p-6">
	<div
		class="flex w-full max-w-3xl flex-col items-center gap-5 rounded-[2rem] border-2 bg-deep/92 px-6 py-10 text-center shadow-2xl shadow-deepest/50
			{outcome?.kind === 'failed' ? 'border-coral/70' : 'border-aqua/40'}"
	>
		{#if !outcome}
			<div class="lane relative h-44 w-full overflow-hidden" aria-hidden="true">
				<div class="swim absolute left-0 top-6 w-48">
					<div class="bob"><Turtle class="w-full" /></div>
				</div>
				{#each [12, 30, 52, 70, 88] as x, i (x)}
					<span
						class="bubble absolute bottom-0 rounded-full border-2 border-white/50 bg-white/10"
						style="left: {x}%; --d: {i * 0.45}s; --s: {0.9 + (i % 3) * 0.5}rem"
					></span>
				{/each}
			</div>
			<h1 class="font-display text-5xl font-black lg:text-6xl">Dispensing…</h1>
			{#if item}
				<p class="text-2xl font-semibold text-aqua-light">{item.name} · {item.size}</p>
			{/if}
			<p class="text-xl text-muted">Please wait while your item drops.</p>
		{:else if outcome.kind === 'ok'}
			<CircleCheck class="size-36 text-credit" strokeWidth={2.25} />
			<h1 class="font-display text-6xl font-black">Enjoy your stay!</h1>
			<p class="text-3xl font-semibold text-sand">Please take your item below.</p>
			{#if outcome.credit > 0}
				<p class="text-2xl text-aqua-light">
					Remaining credit: <span class="font-display font-black text-credit">{peso(outcome.credit)}</span>
				</p>
			{/if}
		{:else}
			<CircleAlert class="size-32 text-coral-ink" strokeWidth={2.25} />
			<h1 class="font-display text-5xl font-black">Sorry, the item didn't drop.</h1>
			<p class="text-3xl font-semibold">
				Your <span class="font-display font-black text-credit">{peso(outcome.credit)}</span> credit is safe.
			</p>
			<p class="text-lg text-muted">Reason: {outcome.reason}</p>
			<button
				type="button"
				class="mt-2 h-20 rounded-2xl bg-credit px-10 font-display text-2xl font-black text-deepest active:brightness-90"
				onclick={() => kiosk.backToShop()}
			>
				Choose another item
			</button>
		{/if}
	</div>
</div>

<style>
	/* Transform/opacity only, so the compositor does the work. */
	.swim {
		animation: swim 3.6s linear infinite;
	}
	.bob {
		animation: bob 1.2s ease-in-out infinite alternate;
	}
	.bubble {
		width: var(--s);
		height: var(--s);
		opacity: 0;
		animation: rise 2.4s ease-in infinite;
		animation-delay: var(--d);
	}
	@keyframes swim {
		from {
			transform: translateX(calc(100cqw + 1rem));
		}
		to {
			transform: translateX(-13rem);
		}
	}
	@keyframes bob {
		from {
			transform: translateY(-0.4rem) rotate(-3deg);
		}
		to {
			transform: translateY(0.4rem) rotate(2deg);
		}
	}
	@keyframes rise {
		0% {
			transform: translateY(0);
			opacity: 0;
		}
		20% {
			opacity: 1;
		}
		100% {
			transform: translateY(-10rem);
			opacity: 0;
		}
	}
	.lane {
		container-type: inline-size;
	}
	@media (prefers-reduced-motion: reduce) {
		.swim,
		.bob,
		.bubble {
			animation: none;
		}
		.swim {
			left: 50%;
			transform: translateX(-50%);
		}
		.bubble {
			display: none;
		}
	}
</style>
