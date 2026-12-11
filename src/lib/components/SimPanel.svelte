<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import { kiosk } from '#lib/kiosk.svelte.ts';
	import { live } from '#lib/live.svelte.ts';
	import { peso } from '#lib/format.ts';

	let open = $state(false);
	let busy = $state(false);
	let message = $state<string | null>(null);

	async function insert(amount: number) {
		busy = true;
		message = null;
		const r = await kiosk.simBill(amount);
		busy = false;
		message = r.ok ? `Inserted ${peso(amount)}` : `Refused: ${r.err ?? 'error'}`;
	}
</script>

{#if open}
	<div class="fixed left-4 top-[8.5rem] z-40 w-80 rounded-2xl border-2 border-gold bg-deepest p-4 shadow-2xl">
		<div class="mb-3 flex items-center justify-between">
			<span class="text-lg font-black text-gold">Simulator: insert bill</span>
			<button
				type="button"
				class="grid size-16 place-items-center rounded-full bg-deep text-aqua-light"
				aria-label="Close simulator panel"
				onclick={() => (open = false)}
			>
				<X class="size-7" />
			</button>
		</div>
		<div class="grid grid-cols-2 gap-2">
			{#each live.settings.payments.acceptedBills as amount (amount)}
				<button
					type="button"
					class="h-16 rounded-xl border border-aqua/40 bg-deep text-xl font-bold active:bg-mid disabled:opacity-40"
					disabled={busy}
					onclick={() => insert(amount)}
				>
					{peso(amount)}
				</button>
			{/each}
		</div>
		{#if message}
			<p class="mt-3 text-base text-muted">{message}</p>
		{/if}
	</div>
{:else}
	<button
		type="button"
		class="fixed left-4 top-[8.5rem] z-40 size-16 rounded-full border-2 border-gold bg-deepest text-lg font-black text-gold shadow-xl"
		onclick={() => (open = true)}
	>
		SIM
	</button>
{/if}
