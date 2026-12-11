// Hidden ways into staff mode from the customer screen. No visible hint, no feedback on a
// wrong sequence.
//  1. PIN: hold the header logo steadily for 3 s, release, then tap the clock within 3 s → PIN pad.
//  2. Door (pending firmware): while the controller reports the door open, a short tap on the
//     logo opens staff mode directly; the server checks the door state again.
// Both only when no credit is in the machine and no vend is running (kiosk.canEnterStaff).
// The one exception to "no feedback": a correctly completed hold → clock while a sale is in
// progress shows a short neutral hint, so staff know why nothing opened.
import { goto } from '$app/navigation';
import { kiosk } from './kiosk.svelte';

const HOLD_MS = 3000;
const ARM_MS = 3000;
const MOVE_PX = 15;
const SHORT_TAP_MS = 600;
const HINT_MS = 3000;
export const BUSY_HINT = 'Finish or clear the current sale first';

export type PadState = 'closed' | 'pin' | 'nostaff';

class StaffEntry {
	pad = $state<PadState>('closed');
	/** Shown on the pad when the server says it is locked. */
	locked = $state(false);
	/** Brief neutral hint (busy), or null. */
	hint = $state<string | null>(null);
	private hintTimer: ReturnType<typeof setTimeout> | null = null;

	private pointerId: number | null = null;
	private downAt = 0;
	private x = 0;
	private y = 0;
	private held = false;
	private holdTimer: ReturnType<typeof setTimeout> | null = null;
	private armedUntil = 0;

	logoDown(e: PointerEvent): void {
		this.reset();
		// Track the hold even while busy (for the busy hint); only offline ignores it.
		if (!kiosk.online) return;
		this.pointerId = e.pointerId;
		this.downAt = Date.now();
		this.x = e.clientX;
		this.y = e.clientY;
		try {
			(e.currentTarget as Element | null)?.setPointerCapture(e.pointerId);
		} catch {
			/* not capturable: moves outside just end the hold */
		}
		this.holdTimer = setTimeout(() => (this.held = true), HOLD_MS);
	}

	logoMove(e: PointerEvent): void {
		if (e.pointerId !== this.pointerId) return;
		if (Math.hypot(e.clientX - this.x, e.clientY - this.y) > MOVE_PX) this.reset();
	}

	logoUp(e: PointerEvent): void {
		if (e.pointerId !== this.pointerId) return;
		const held = this.held;
		const short = Date.now() - this.downAt < SHORT_TAP_MS;
		this.reset();
		if (held) {
			this.armedUntil = Date.now() + ARM_MS;
		} else if (short && kiosk.doorOpen && kiosk.canEnterStaff) {
			void this.enterByDoor();
		}
	}

	logoCancel(): void {
		this.reset();
	}

	clockTap(): void {
		const armed = Date.now() <= this.armedUntil;
		this.armedUntil = 0;
		if (!armed) return;
		if (kiosk.canEnterStaff) void this.openPad();
		else if (kiosk.online) this.showHint(BUSY_HINT);
	}

	private showHint(text: string): void {
		if (this.hintTimer) clearTimeout(this.hintTimer);
		this.hint = text;
		this.hintTimer = setTimeout(() => {
			this.hint = null;
			this.hintTimer = null;
		}, HINT_MS);
	}

	private reset(): void {
		if (this.holdTimer) clearTimeout(this.holdTimer);
		this.holdTimer = null;
		this.pointerId = null;
		this.held = false;
	}

	private async openPad(): Promise<void> {
		let st: { hasStaff: boolean; locked: boolean; busy: boolean } | null = null;
		try {
			const res = await fetch('/api/staff/status', { cache: 'no-store' });
			// 404: staff mode not available from here. Do nothing, show nothing.
			if (!res.ok) return;
			st = await res.json();
		} catch {
			return;
		}
		if (!st) return;
		if (st.busy || !kiosk.canEnterStaff) return this.showHint(BUSY_HINT);
		this.locked = st.locked;
		this.pad = st.hasStaff ? 'pin' : 'nostaff';
	}

	closePad(): void {
		this.pad = 'closed';
		this.locked = false;
	}

	/** Returns an error message for the pad, or null after a successful sign-in. */
	async submitPin(pin: string): Promise<string | null> {
		const r = await post('/api/staff/login', { pin });
		if (r.ok) {
			this.closePad();
			await goto('/staff');
			return null;
		}
		if (r.err === 'locked') {
			this.locked = true;
			return 'Try again later.';
		}
		if (r.err === 'busy') {
			this.closePad();
			this.showHint(BUSY_HINT);
			return null;
		}
		if (r.err === 'no_staff') {
			this.pad = 'nostaff';
			return null;
		}
		return 'Wrong PIN.';
	}

	/** Door entry (pending firmware). The server checks the door is really open. */
	async enterByDoor(): Promise<void> {
		const r = await post('/api/staff/door', {});
		if (r.ok) await goto('/staff');
	}
}

async function post(url: string, body: unknown): Promise<{ ok: boolean; err?: string }> {
	try {
		const res = await fetch(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		if (res.status === 404) return { ok: false, err: 'unavailable' };
		return (await res.json()) as { ok: boolean; err?: string };
	} catch {
		return { ok: false, err: 'network' };
	}
}

export const staffEntry = new StaffEntry();

/** Hook for the door switch; see staffEntry.enterByDoor (kept as a named export for the firmware work). */
export const enterStaffByDoor = () => staffEntry.enterByDoor();
