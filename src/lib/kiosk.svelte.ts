// Client-side kiosk state, fed by the /api/stream EventSource.
// UI state machine: attract | shop | sheet | vending | result, with offline on top.
import { VEND_WATCHDOG_MS } from './config';
import { live, setLiveSettings } from './live.svelte';
import type { KioskSettings } from './settings';
import type { ControllerEvent, ControllerState, Item, SimState, Snapshot, VendRecovered, VendResult } from './types';

export type Mode = 'attract' | 'shop' | 'sheet' | 'vending' | 'result';
export type View = Mode | 'connecting' | 'offline';

/** Show "Connecting…" instead of "Out of service" for this long after page load. */
const CONNECT_GRACE_MS = 4000;

/** Why the bill slot is off, in short customer words (credit bar, returned-bill notice). */
export interface BillPause {
	title: string;
	detail: string;
}

/** How long the "bill returned" notice stays on the customer screen. */
const BILL_RETURNED_MS = 4500;

export type Outcome =
	| { kind: 'ok'; slot: number; credit: number }
	| { kind: 'failed'; slot: number; credit: number; reason: string };

class Kiosk {
	streamUp = $state(false);
	daemonConnected = $state(false);
	simulator = $state(false);
	cs = $state<ControllerState | null>(null);
	/** Shop catalog from kiosk.db (the kiosk owns products in protocol v2). */
	products = $state<Item[]>([]);
	/** Simulator outputs (LEDs, buzzer) for the SIM panel; null on real hardware. */
	sim = $state<SimState | null>(null);
	/** Last buzzer sound the simulator played (sim.buzz is only set while it sounds). */
	simLastBuzz = $state<{ pattern: string; at: number } | null>(null);
	/** Dev: the SIM panel is open. */
	simOpen = $state(false);
	/** Staff mode is open (maybe on another device): bills are paused. */
	staffActive = $state(false);
	/** A bill was pushed back because the slot was off (simulator: set when a SIM bill is refused). */
	billReturned = $state<BillPause | null>(null);

	mode = $state<Mode>('shop');
	/** Slot open in the product sheet. */
	selectedSlot = $state<number | null>(null);
	/** Slot being vended (vending/result screens). */
	vendSlot = $state<number | null>(null);
	vendPending = $state(false);
	vendError = $state<string | null>(null);
	outcome = $state<Outcome | null>(null);

	credit = $derived(this.cs?.status?.credit ?? 0);
	catalog = $derived([...this.products].sort((a, b) => a.row - b.row || a.col - b.col));
	online = $derived(this.streamUp && this.daemonConnected && this.cs?.connected === true);
	/** True until the first time we are online, or the grace period ends. */
	connecting = $state(true);
	view = $derived<View>(this.online ? this.mode : this.connecting ? 'connecting' : 'offline');
	selected = $derived(this.findItem(this.selectedSlot));
	/** Something on the shelf can be bought now (same rule as the server's hasSellable). */
	anySellable = $derived(
		this.products.some((i) => i.available && !i.outOfOrder && i.stock > 0 && i.price >= 1 && i.name !== '')
	);
	/** Why bills are not taken right now, or null while the slot is on. */
	billPause = $derived<BillPause | null>(this.pauseReason());
	vendItem = $derived(this.findItem(this.vendSlot));
	/** Door switch from the controller status. Door open: one logo tap opens the PIN pad. */
	doorOpen = $derived(this.online && this.cs?.status?.door_open === true);
	/**
	 * Staff mode may only be entered on the shop screen with no vend running, and with no credit
	 * unless the door is open (staff at the machine, e.g. to clear a stuck credit).
	 */
	canEnterStaff = $derived(
		this.online &&
			this.mode === 'shop' &&
			(this.credit === 0 || this.doorOpen) &&
			!this.vendPending &&
			(this.cs?.status?.state ?? 'idle') === 'idle'
	);

	private billReturnedTimer: ReturnType<typeof setTimeout> | null = null;
	private es: EventSource | null = null;
	private lastTouch = Date.now();
	/** When attract mode was left; the click that woke the screen is swallowed. */
	wokeAt = 0;
	private resultTimer: ReturnType<typeof setTimeout> | null = null;
	private watchdog: ReturnType<typeof setTimeout> | null = null;
	private reopenTimer: ReturnType<typeof setTimeout> | null = null;

	findItem(slot: number | null): Item | null {
		if (slot == null) return null;
		return this.products.find((i) => i.slot === slot) ?? null;
	}

	/** Start the stream and the idle timer. Returns a stop function. */
	start(): () => void {
		// The customer page unmounts while staff mode (/staff) is open, which stops the idle timer
		// but not the clock: count from now, so leaving staff mode shows the shop, not the ads.
		this.lastTouch = Date.now();
		if (this.mode === 'attract') this.mode = 'shop';
		this.open();
		const idle = setInterval(() => this.checkIdle(), 1000);
		const grace = setTimeout(() => (this.connecting = false), CONNECT_GRACE_MS);
		return () => {
			clearInterval(idle);
			clearTimeout(grace);
			this.clearResultTimer();
			this.clearWatchdog();
			if (this.reopenTimer) clearTimeout(this.reopenTimer);
			this.es?.close();
			this.es = null;
		};
	}

	private open(): void {
		const es = new EventSource('/api/stream');
		this.es = es;
		es.addEventListener('open', () => (this.streamUp = true));
		es.addEventListener('error', () => {
			this.streamUp = false;
			// EventSource retries on its own unless the server answered with an error status.
			if (es.readyState === EventSource.CLOSED && this.es === es) {
				this.reopenTimer = setTimeout(() => this.open(), 3000);
			}
		});
		es.addEventListener('snapshot', (e) => this.onSnapshot(parse<Snapshot>(e)));
		es.addEventListener('state', (e) => this.onState(parse<Partial<ControllerState>>(e)));
		es.addEventListener('event', (e) => this.onEvent(parse<ControllerEvent>(e)));
		es.addEventListener('settings', (e) => setLiveSettings(parse<KioskSettings>(e)));
		es.addEventListener('products', (e) => {
			const p = parse<Item[]>(e);
			if (Array.isArray(p)) this.products = p;
		});
		es.addEventListener('sim', (e) => this.onSim(parse<SimState>(e)));
		es.addEventListener('staff', (e) => (this.staffActive = parse<{ active: boolean }>(e)?.active === true));
		es.addEventListener('vend_recovered', (e) => this.onRecovered(parse<VendRecovered>(e)));
	}

	private onSnapshot(s: Snapshot | null): void {
		if (!s) return;
		this.streamUp = true;
		this.daemonConnected = s.daemonConnected;
		this.simulator = s.simulator;
		if (s.state) this.cs = s.state;
		if (Array.isArray(s.products)) this.products = s.products;
		this.onSim(s.sim ?? null);
		this.staffActive = s.staff === true;
		setLiveSettings(s.settings);
		if (this.online) this.connecting = false;
		// We may have missed the end of a vend while disconnected.
		if (this.mode === 'vending' && s.state?.status?.state === 'idle') this.backToShop();
	}

	private onState(patch: Partial<ControllerState> | null): void {
		if (!patch || !this.cs) return;
		const prevCredit = this.credit;
		this.cs = { ...this.cs, ...patch };
		if (this.credit > prevCredit) {
			this.lastTouch = Date.now();
			if (this.mode === 'attract') this.mode = 'shop';
		}
	}

	private onEvent(ev: ControllerEvent | null): void {
		if (!ev) return;
		switch (ev.t) {
			case 'vend_started':
				this.touch();
				this.vendSlot = ev.slot;
				this.vendError = null;
				this.outcome = null;
				this.clearResultTimer();
				this.mode = 'vending';
				this.armWatchdog();
				break;
			case 'vend_ok':
				this.showOutcome({ kind: 'ok', slot: ev.slot, credit: ev.credit }, resultMs());
				break;
			case 'vend_failed':
				this.showOutcome(
					{ kind: 'failed', slot: ev.slot, credit: ev.credit, reason: ev.reason },
					resultMs() * 2
				);
				break;
			case 'vend_start_failed':
				if (this.mode === 'vending') {
					this.clearWatchdog();
					this.selectedSlot = ev.slot;
					this.vendError = 'start_failed';
					this.mode = 'sheet';
				}
				break;
		}
	}

	private onSim(sim: SimState | null): void {
		this.sim = sim;
		if (sim?.buzz) this.simLastBuzz = { pattern: sim.buzz.pattern ?? 'tones', at: Date.now() };
	}

	/** A vend result the daemon learned after a detach: finish the vending screen with it. */
	private onRecovered(o: VendRecovered | null): void {
		if (!o || this.mode !== 'vending' || (this.vendSlot !== null && this.vendSlot !== o.slot)) return;
		if (o.result === 'ok') this.showOutcome({ kind: 'ok', slot: o.slot, credit: o.credit ?? this.credit }, resultMs());
		else this.showOutcome({ kind: 'failed', slot: o.slot, credit: o.credit ?? this.credit, reason: o.reason ?? 'failed' }, resultMs() * 2);
	}

	private showOutcome(o: Outcome, ms: number): void {
		this.touch();
		this.clearWatchdog();
		this.vendSlot = o.slot;
		this.outcome = o;
		this.selectedSlot = null;
		this.mode = 'result';
		this.clearResultTimer();
		this.resultTimer = setTimeout(() => this.backToShop(), ms);
	}

	/** Any touch on the screen. */
	touch(): void {
		this.lastTouch = Date.now();
		if (this.mode === 'attract') {
			this.wokeAt = this.lastTouch;
			this.mode = 'shop';
		}
	}

	private checkIdle(): void {
		if (this.mode !== 'shop' && this.mode !== 'sheet') return;
		if (this.credit > 0 || this.vendPending) return;
		if (!live.settings.ads.enabled) return;
		if (Date.now() - this.lastTouch < live.settings.screen.idleSeconds * 1000) return;
		this.selectedSlot = null;
		this.vendError = null;
		this.mode = 'attract';
	}

	openItem(item: Item): void {
		if (!item.available || item.outOfOrder || item.stock <= 0) return;
		this.selectedSlot = item.slot;
		this.vendError = null;
		this.mode = 'sheet';
	}

	closeSheet(): void {
		if (this.vendPending) return;
		this.selectedSlot = null;
		this.vendError = null;
		if (this.mode === 'sheet') this.mode = 'shop';
	}

	backToShop(): void {
		this.clearResultTimer();
		this.clearWatchdog();
		this.outcome = null;
		this.vendSlot = null;
		this.selectedSlot = null;
		this.vendError = null;
		this.mode = 'shop';
	}

	async vend(): Promise<void> {
		const item = this.selected;
		if (!item || this.vendPending) return;
		this.vendPending = true;
		this.vendError = null;
		try {
			const res = await postJson<VendResult>('/api/vend', { slot: item.slot });
			if (res.ok) {
				// vend_started may already have moved us on.
				if (this.mode === 'sheet') {
					this.vendSlot = item.slot;
					this.mode = 'vending';
					this.armWatchdog();
				}
			} else {
				this.vendError = res.err ?? 'error';
			}
		} finally {
			this.vendPending = false;
		}
	}

	private pauseReason(): BillPause | null {
		const st = this.cs?.status;
		if (!this.online) return { title: 'Machine offline', detail: "Bills can't be taken right now" };
		if (!st || st.accepting) return null;
		const wait = 'Please wait — bills are paused';
		if (st.door_open || this.staffActive || st.state === 'testing') return { title: 'Machine is being serviced', detail: wait };
		if (st.state === 'fault') return { title: 'Machine needs a check', detail: "Bills can't be taken right now" };
		if (st.state === 'starting' || st.state === 'vending') return { title: 'Dropping your item', detail: 'Please wait a moment' };
		if (!this.anySellable) return { title: 'Sorry, everything is sold out', detail: "Bills can't be taken right now" };
		return { title: 'Bill slot paused', detail: 'Please wait a moment' };
	}

	async simBill(amount: number): Promise<VendResult> {
		this.touch();
		const r = await postJson<VendResult>('/api/sim/bill', { amount });
		// A real acceptor that is switched off pushes the bill straight back out: show that.
		if (!r.ok && r.err === 'not_accepting') this.showBillReturned();
		return r;
	}

	private showBillReturned(): void {
		const why = this.billPause;
		this.billReturned = { title: 'Bill returned', detail: why?.title ?? "Bills can't be taken right now" };
		if (this.billReturnedTimer) clearTimeout(this.billReturnedTimer);
		this.billReturnedTimer = setTimeout(() => (this.billReturned = null), BILL_RETURNED_MS);
	}

	/** Simulator only: open/close the simulated door switch. */
	async simDoor(open: boolean): Promise<{ ok: boolean; err?: string }> {
		return postJson<{ ok: boolean; err?: string }>('/api/sim/door', { open });
	}

	/** Simulator only: make every run of `slot` a motor fault (0 = none). */
	async simFail(slot: number): Promise<{ ok: boolean; err?: string }> {
		return postJson<{ ok: boolean; err?: string }>('/api/sim/fail', { slot });
	}

	/** Simulator only: reset the simulated controller. */
	async simReboot(): Promise<{ ok: boolean; err?: string }> {
		return postJson<{ ok: boolean; err?: string }>('/api/sim/reboot', {});
	}

	private armWatchdog(): void {
		this.clearWatchdog();
		this.watchdog = setTimeout(() => {
			if (this.mode === 'vending') this.backToShop();
		}, VEND_WATCHDOG_MS);
	}

	private clearWatchdog(): void {
		if (this.watchdog) clearTimeout(this.watchdog);
		this.watchdog = null;
	}

	private clearResultTimer(): void {
		if (this.resultTimer) clearTimeout(this.resultTimer);
		this.resultTimer = null;
	}
}

const resultMs = () => live.settings.screen.resultSeconds * 1000;

function parse<T>(e: Event): T | null {
	try {
		return JSON.parse((e as MessageEvent<string>).data) as T;
	} catch {
		return null;
	}
}

async function postJson<T extends VendResult>(url: string, body: unknown): Promise<T> {
	try {
		const res = await fetch(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		return (await res.json()) as T;
	} catch {
		return { ok: false, err: 'timeout' } as T;
	}
}

export const kiosk = new Kiosk();
