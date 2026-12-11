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

	async function toggleDoor() {
		busy = true;
		message = null;
		const want = !kiosk.doorOpen;
		const r = await kiosk.simDoor(want);
		busy = false;
		message = r.ok ? `Door ${want ? 'opened' : 'closed'}` : `Door: ${r.err ?? 'error'}`;
	}
</script>

<!-- Dev only. The toggle sits in the shop header (never over text); the panel opens below it. -->
<button
	type="button"
	class="size-16 shrink-0 rounded-full border-2 border-gold bg-deepest text-lg font-black text-gold shadow-xl [@media(max-height:760px)]:size-14"
	aria-expanded={open}
	onclick={() => (open = !open)}
>
	SIM
</button>

{#if open}
	<div class="fixed left-4 top-[8.5rem] z-40 w-80 rounded-2xl border-2 border-gold bg-deepest p-4 shadow-2xl">
		<div class="mb-3 flex items-center justify-between">
			<span class="text-lg font-black text-gold">Simulator</span>
			<button
				type="button"
				class="grid size-16 place-items-center rounded-full bg-deep text-aqua-light"
				aria-label="Close simulator panel"
				onclick={() => (open = false)}
			>
				<X class="size-7" />
			</button>
		</div>
		<button
			type="button"
			class="mb-3 flex h-16 w-full items-center justify-between rounded-xl border-2 px-4 text-xl font-bold disabled:opacity-40 {kiosk.doorOpen
				? 'border-gold bg-gold/20 text-gold'
				: 'border-aqua/40 bg-deep text-aqua-light'}"
			disabled={busy}
			aria-pressed={kiosk.doorOpen}
			onclick={toggleDoor}
		>
			<span>Door: {kiosk.doorOpen ? 'open' : 'closed'}</span>
			<span class="text-base font-semibold">{kiosk.doorOpen ? 'Close' : 'Open'}</span>
		</button>
		<p class="mb-2 text-base font-semibold text-muted">Insert bill</p>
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
{/if}
