<!--
	The staff toast (see toast.svelte.ts): bottom-center above the tab bar, or higher while a
	bottom bar is up. Taps pass through around it; tapping the toast hides it.
-->
<script lang="ts">
	import { fly } from 'svelte/transition';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import { dismissToast, toasts } from '#lib/toast.svelte.ts';

	async function act() {
		const a = toasts.current?.action;
		dismissToast();
		await a?.run();
	}
</script>

<div
	class="pointer-events-none fixed inset-x-0 z-[60] flex justify-center px-4 {toasts.lifts > 0
		? 'bottom-46'
		: 'bottom-24 [@media(max-height:760px)]:bottom-20'}"
	role="status"
	aria-live="polite"
>
	{#if toasts.current}
		{@const t = toasts.current}
		{#key t.id}
			<div
				class="pointer-events-auto flex max-w-[min(92vw,44rem)] items-center gap-3 rounded-2xl py-2 pl-4 shadow-2xl shadow-deepest/80 {t.action
					? 'pr-2'
					: 'pr-5'} {t.ok ? 'bg-credit text-deepest' : 'bg-coral text-coral-on'}"
				in:fly={{ y: 24, duration: 160 }}
				data-testid="toast"
				data-ok={t.ok}
			>
				<button type="button" class="flex min-h-14 min-w-0 items-center gap-3 text-left text-xl font-black" onclick={dismissToast}>
					{#if t.ok}<CircleCheck class="size-7 shrink-0" />{:else}<CircleAlert class="size-7 shrink-0" />{/if}
					<span class="min-w-0">{t.text}</span>
				</button>
				{#if t.action}
					<button
						type="button"
						class="h-14 shrink-0 rounded-xl border-2 border-current/60 bg-deepest/15 px-5 text-xl font-black uppercase tracking-wide active:bg-deepest/30"
						onclick={act}>{t.action.label}</button
					>
				{/if}
			</div>
		{/key}
	{/if}
</div>
