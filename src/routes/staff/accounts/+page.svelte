<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import PinPad from '#lib/components/PinPad.svelte';
	import { fmtTime, staffPost } from '#lib/staff-client.ts';
	import { toast, toastError } from '#lib/toast.svelte.ts';
	import { assignableRoles, canManageStaff, ROLE_LABEL, type Role } from '#lib/roles.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let adding = $state(false);
	let newName = $state('');
	let newRole = $state<Role>('staff');
	const me = $derived(data.me);
	const roleChoices = $derived(assignableRoles(me.role));
	const ROLE_COLOR: Record<Role, string> = { owner: 'text-gold', admin: 'text-credit', staff: 'text-aqua-light' };
	let confirmDisable = $state<number | null>(null);

	// PIN entry (twice) for "add" or "reset".
	let pinFor = $state<{ mode: 'add' } | { mode: 'reset' | 'enable'; id: number; name: string } | null>(null);
	let firstPin = $state<string | null>(null);

	const activeOwners = $derived(data.staff.filter((s) => s.role === 'owner' && !s.disabled).length);

	const KIND: Record<string, string> = {
		login_ok: 'Signed in',
		login_fail: 'Wrong PIN',
		login_locked: 'Attempt while locked',
		// Older entries from the removed PIN-less door sign-in.
		door: 'Door entry (no PIN, old)',
		door_refused: 'Door entry refused (old)',
		logout: 'Left staff mode',
		settings_saved: 'Settings saved',
		staff_added: 'Staff added',
		staff_disabled: 'Staff disabled',
		staff_enabled: 'Staff enabled',
		pin_reset: 'PIN reset',
		product_saved: 'Product saved',
		product_copied: 'Product copied',
		photo_saved: 'Photo saved',
		photo_removed: 'Photo removed',
		stock_set: 'Stock changed',
		stock_fill_all: 'Filled all slots',
		stock_fill_row: 'Filled a row',
		stock_restored: 'Fill undone',
		motor_test: 'Motor test',
		credit_cleared: 'Credit cleared',
		credit_clear_failed: 'Clear credit failed'
	};

	function startPin(p: NonNullable<typeof pinFor>) {
		firstPin = null;
		pinFor = p;
	}

	async function onPin(pin: string): Promise<string | null> {
		if (!pinFor) return null;
		if (firstPin === null) {
			firstPin = pin;
			return null;
		}
		if (pin !== firstPin) {
			firstPin = null;
			return 'PINs did not match. Start again.';
		}
		const target = pinFor;
		const r =
			target.mode === 'add'
				? await staffPost('/api/staff/accounts', { action: 'add', name: newName, role: newRole, pin })
				: await staffPost('/api/staff/accounts', { action: target.mode === 'enable' ? 'enable' : 'reset_pin', id: target.id, pin });
		firstPin = null;
		if (!r.ok) {
			if (r.err === 'pin_taken') return 'That PIN is already used. Pick another.';
			pinFor = null;
			toastError(r.message ?? `Failed (${r.err}).`);
			return null;
		}
		pinFor = null;
		if (target.mode === 'add') {
			toast(`Added ${newName.trim()}.`);
			adding = false;
			newName = '';
			newRole = 'staff';
		} else if (target.mode === 'enable') {
			toast(`${target.name} enabled with a new PIN.`);
		} else {
			toast(`PIN changed for ${target.name}.`);
		}
		await invalidateAll();
		return null;
	}

	async function disable(id: number) {
		confirmDisable = null;
		const r = await staffPost('/api/staff/accounts', { action: 'disable', id });
		if (r.ok) toast('Account disabled.');
		else toastError(r.message ?? `Failed (${r.err}).`);
		await invalidateAll();
	}

	const nameOk = $derived(newName.trim().length >= 1 && newName.trim().length <= 40);
</script>

<!-- Accounts left, audit log right on wide screens. -->
<div class="mx-auto grid w-full max-w-4xl gap-4 wide:max-w-[1600px] wide:grid-cols-2 wide:items-start">
	<section class="flex min-w-0 flex-col gap-3 rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
		<div class="flex items-center justify-between gap-3">
			<h2 class="font-display text-2xl font-black">Staff accounts</h2>
			{#if !adding}
				<button type="button" class="h-16 rounded-2xl bg-credit px-6 text-xl font-black text-deepest" onclick={() => (adding = true)}>Add staff</button>
			{/if}
		</div>

		{#if adding}
			<div class="flex flex-col gap-3 rounded-xl border-2 border-gold/50 bg-deepest/60 p-4">
				<label class="flex flex-col gap-1 text-lg text-aqua-light">
					Name
					<input class="h-16 rounded-xl border-2 border-aqua/40 bg-deepest px-4 text-xl text-white" maxlength="40" bind:value={newName} />
				</label>
				<div class="grid gap-2" style="grid-template-columns: repeat({roleChoices.length}, minmax(0, 1fr))" role="radiogroup" aria-label="Role">
					{#each roleChoices as r (r)}
						<button
							type="button"
							role="radio"
							aria-checked={newRole === r}
							class="h-16 rounded-xl border-2 text-xl font-bold capitalize {newRole === r ? 'border-gold bg-gold/15 text-gold' : 'border-aqua/30 text-aqua-light'}"
							onclick={() => (newRole = r)}>{ROLE_LABEL[r]}</button
						>
					{/each}
				</div>
				<p class="text-base text-muted">
					{#if roleChoices.length > 1}Owners can do everything. Admins run the machine: products, prices, settings and staff accounts.{/if}
					Staff can fill stock, test motors and view sales and the machine.
				</p>
				<div class="flex gap-3">
					<button type="button" class="h-16 flex-1 rounded-2xl border-2 border-aqua/40 text-xl font-bold text-aqua-light" onclick={() => (adding = false)}>Cancel</button>
					<button type="button" class="h-16 flex-[2] rounded-2xl bg-credit text-xl font-black text-deepest disabled:opacity-40" disabled={!nameOk} onclick={() => startPin({ mode: 'add' })}>
						Set PIN…
					</button>
				</div>
			</div>
		{/if}

		<ul class="flex flex-col">
			{#each data.staff as s (s.id)}
				<li class="flex flex-wrap items-center gap-3 border-t border-aqua/15 py-3 first:border-t-0">
					<div class="min-w-0 flex-1 {s.disabled ? 'opacity-50' : ''}">
						<div class="truncate text-xl font-bold">{s.name}</div>
						<div class="text-base text-muted">
							#{s.id} · <span class={ROLE_COLOR[s.role]}>{ROLE_LABEL[s.role]}</span>
							{s.disabled ? '· disabled' : ''} · since {new Date(s.created_at).toLocaleDateString('en-PH')}
						</div>
					</div>
					{#if s.disabled}
						{#if canManageStaff(me, s, 'enable')}
							<button type="button" class="h-16 rounded-2xl border-2 border-aqua/40 px-4 text-lg font-bold text-aqua-light" onclick={() => startPin({ mode: 'enable', id: s.id, name: s.name })}>
								Enable…
							</button>
						{/if}
					{:else}
						{#if canManageStaff(me, s, 'reset_pin')}
							<button type="button" class="h-16 rounded-2xl border-2 border-aqua/40 px-4 text-lg font-bold text-aqua-light" onclick={() => startPin({ mode: 'reset', id: s.id, name: s.name })}>
								Reset PIN
							</button>
						{/if}
						{#if !canManageStaff(me, s, 'disable')}
							<!-- not this actor's to disable -->
						{:else if confirmDisable === s.id}
							<button type="button" class="h-16 rounded-2xl bg-coral px-4 text-lg font-black text-coral-on" onclick={() => disable(s.id)}>Confirm disable</button>
							<button type="button" class="h-16 rounded-2xl border-2 border-aqua/40 px-4 text-lg font-bold" onclick={() => (confirmDisable = null)}>Keep</button>
						{:else}
							<button
								type="button"
								class="h-16 rounded-2xl border-2 border-coral/60 px-4 text-lg font-bold text-coral-ink disabled:opacity-40"
								disabled={s.role === 'owner' && activeOwners <= 1}
								title={s.role === 'owner' && activeOwners <= 1 ? 'Last active owner' : undefined}
								onclick={() => (confirmDisable = s.id)}>Disable</button
							>
						{/if}
					{/if}
				</li>
			{/each}
		</ul>
	</section>

	<section class="min-w-0 rounded-2xl border-2 border-aqua/30 bg-deep/90 p-4">
		<h2 class="mb-2 font-display text-2xl font-black">Audit log <span class="text-lg text-muted">(last {data.audit.length})</span></h2>
		<ul class="flex flex-col text-lg">
			{#each data.audit as a (a.id)}
				<li class="flex flex-wrap items-baseline gap-x-3 border-t border-aqua/15 py-1.5 first:border-t-0">
					<span class="w-36 shrink-0 text-base text-muted tabular-nums">{fmtTime(a.ts)}</span>
					<span class="font-bold {a.kind === 'login_fail' || a.kind === 'login_locked' || a.kind === 'door_refused' ? 'text-coral-ink' : ''}">
						{KIND[a.kind] ?? a.kind}
					</span>
					{#if a.staff_name}<span class="text-aqua-light">{a.staff_name}</span>{/if}
					{#if a.detail}<span class="text-muted">{a.detail}</span>{/if}
					<span class="ml-auto text-sm text-muted">{a.ip ?? ''}</span>
				</li>
			{/each}
		</ul>
	</section>
</div>

{#if pinFor}
	<PinPad
		title={pinFor.mode === 'add' ? `PIN for ${newName.trim()}` : `New PIN for ${pinFor.name}`}
		subtitle={firstPin === null ? 'Enter a 6-digit PIN' : 'Enter it again'}
		onsubmit={onPin}
		oncancel={() => {
			pinFor = null;
			firstPin = null;
		}}
	/>
{/if}
