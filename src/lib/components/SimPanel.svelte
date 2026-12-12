<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import { kiosk } from '#lib/kiosk.svelte.ts';
	import { live } from '#lib/live.svelte.ts';
	import { peso } from '#lib/format.ts';
	import LedDot from './LedDot.svelte';

	let busy = $state(false);
	let message = $state<string | null>(null);
	const lastBuzz = $derived(kiosk.simLastBuzz);
	const rgb = $derived(kiosk.sim?.leds.rgb ?? null);
	const status = $derived(kiosk.sim?.leds.status ?? null);
	const sounding = $derived(!!kiosk.sim?.buzz);

	async function run(fn: () => Promise<{ ok: boolean; err?: string }>, okText: string, label: string) {
		busy = true;
		message = null;
		const r = await fn();
		busy = false;
		message = r.ok ? okText : `${label}: ${r.err ?? 'error'}`;
	}

	const insert = (amount: number) =>
		run(async () => {
			const r = await kiosk.simBill(amount);
			return r.ok || r.err !== 'not_accepting' ? r : { ok: false, err: 'acceptor off, bill pushed back' };
		}, `Inserted ${peso(amount)}`, `${peso(amount)} refused`);
	function toggleDoor() {
		const want = !kiosk.doorOpen;
		return run(() => kiosk.simDoor(want), `Door ${want ? 'opened' : 'closed'}`, 'Door');
	}
	const reboot = () => run(() => kiosk.simReboot(), 'Controller rebooted', 'Reboot');
	// Motor fault slot (0 = none): every vend/test of it fails until changed.
	const failSlot = $derived(kiosk.sim?.fail_slot ?? 0);
	let failText = $state('');
	function setFail(slot: number) {
		failText = '';
		return run(() => kiosk.simFail(slot), slot ? `Slot ${slot} motor will fault` : 'No faulty motor', 'Fault slot');
	}
</script>

<!-- Dev only. Opened by the SIM button in the shop header; stays up on every customer view
     (vending and result screens too) so the LED and buzzer cues can be watched. -->
{#if kiosk.simOpen}
	<div class="fixed left-4 top-[8.5rem] z-40 w-80 rounded-2xl border-2 border-gold bg-deepest p-4 shadow-2xl">
		<div class="mb-3 flex items-center justify-between">
			<span class="text-lg font-black text-gold">Simulator</span>
			<button
				type="button"
				class="grid size-16 place-items-center rounded-full bg-deep text-aqua-light"
				aria-label="Close simulator panel"
				onclick={() => (kiosk.simOpen = false)}
			>
				<X class="size-7" />
			</button>
		</div>

		<!-- Outputs: what the controller's lights and buzzer are doing now. -->
		<div class="mb-3 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 rounded-xl border border-aqua/25 bg-deep/70 p-3 text-base" data-testid="sim-outputs">
			<LedDot mode={rgb?.mode ?? 'off'} color={rgb?.color} period={rgb?.period_ms} class="size-9" />
			<span>
				<span class="font-bold">RGB</span>
				<span class="text-aqua-light">{rgb ? `${rgb.mode}${rgb.mode === 'off' ? '' : ` ${rgb.color}`}` : '—'}</span>
				{#if kiosk.sim?.offline}<span class="text-coral-ink">(offline light)</span>{/if}
			</span>
			<LedDot mode={status?.mode ?? 'off'} color="#20D060" period={status?.period_ms} class="size-6 justify-self-center" />
			<span><span class="font-bold">Status</span> <span class="text-aqua-light">{status?.mode ?? '—'}</span></span>
			<span class="grid size-9 place-items-center text-xl {sounding ? 'text-gold' : 'text-muted'}" aria-hidden="true">♪</span>
			<span>
				<span class="font-bold">Buzzer</span>
				<span class="text-aqua-light">{lastBuzz ? `${lastBuzz.pattern}${sounding ? ' (now)' : ''}` : 'none yet'}</span>
			</span>
			<span></span>
			<span class="text-sm text-muted">
				Accepting {kiosk.sim?.accepting ? 'yes' : 'no'} · credit {peso(kiosk.sim?.credit ?? 0)} · {kiosk.sim?.state ?? '—'}
			</span>
		</div>

		<div class="mb-3 grid grid-cols-2 gap-2">
			<button
				type="button"
				class="flex h-16 flex-col items-center justify-center rounded-xl border-2 text-lg font-bold leading-tight disabled:opacity-40 {kiosk.doorOpen
					? 'border-gold bg-gold/20 text-gold'
					: 'border-aqua/40 bg-deep text-aqua-light'}"
				disabled={busy}
				aria-pressed={kiosk.doorOpen}
				onclick={toggleDoor}
			>
				<span>Door {kiosk.doorOpen ? 'open' : 'closed'}</span>
				<span class="text-sm font-semibold">{kiosk.doorOpen ? 'Close' : 'Open'}</span>
			</button>
			<button
				type="button"
				class="h-16 rounded-xl border-2 border-coral/60 bg-deep text-lg font-bold leading-tight text-coral-ink disabled:opacity-40"
				disabled={busy}
				onclick={reboot}>Reboot controller</button
			>
		</div>
		<div class="mb-3 flex items-center gap-2" data-testid="sim-fail">
			<span class="flex-1 text-base font-semibold text-muted">Faulty motor: <span class="text-aqua-light">{failSlot ? `slot ${failSlot}` : 'none'}</span></span>
			<input
				class="h-12 w-16 rounded-lg border border-aqua/40 bg-deep px-2 text-center text-lg"
				inputmode="numeric"
				maxlength="3"
				placeholder="#"
				aria-label="Faulty slot number"
				bind:value={failText}
			/>
			<button
				type="button"
				class="h-12 rounded-lg border border-aqua/40 bg-deep px-3 text-base font-bold disabled:opacity-40"
				disabled={busy || !/^\d{1,3}$/.test(failText)}
				onclick={() => setFail(Number(failText))}>Set</button
			>
			<button type="button" class="h-12 rounded-lg border border-aqua/40 bg-deep px-3 text-base font-bold disabled:opacity-40" disabled={busy || !failSlot} onclick={() => setFail(0)}
				>None</button
			>
		</div>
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
			<p class="mt-3 text-base text-muted" role="status">{message}</p>
		{/if}
	</div>
{/if}
