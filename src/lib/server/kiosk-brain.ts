// The kiosk side of host protocol v2: the controller does nothing on its own while attached,
// so the kiosk server decides when bills are accepted, what the LEDs show and when the buzzer
// sounds, seeds the products table on first run, and takes stock off after a vend.
// One instance per server process (kept across dev HMR reloads).
import { daemon, type BridgeMessage } from './daemon';
import { decrementStock, ensureSlots, hasSellable, notifyProducts, onProducts, productCount, seedIfEmpty, type SampleItem } from './products';
import { recordHealth } from './slot-health';
import { getSettings, onSettings, staffModeActive } from './staff';
import { isMotorFault, motorText } from '#lib/motor.ts';
import { defaultSettings } from '#lib/settings.ts';
import type { ControllerEvent, LedMode } from '#lib/types.ts';

const TICK_MS = 2000;
const TEST_TIMEOUT_MS = 30_000;

export type BuzzPattern = 'ok' | 'bill' | 'vend' | 'error' | 'attention';
export interface LedSpec {
	target: 'status' | 'rgb';
	mode: LedMode;
	color?: string;
	period_ms?: number;
}
export type Cue = 'off' | 'idle' | 'credit' | 'vending' | 'fault' | 'staff';

type TestWaiter = { slot: number; resolve: (r: { ok: boolean; motor: string } | null) => void; timer: ReturnType<typeof setTimeout> };

class KioskBrain {
	private started = false;
	/** Customer screens with an open /api/stream. */
	private screens = 0;
	staffActive = false;
	/** What we last told the controller (null = unknown, send again). */
	accept: boolean | null = null;
	leds: { status: LedSpec | null; rgb: LedSpec | null } = { status: null, rgb: null };
	cue: Cue = 'off';
	lastBuzz: { pattern: BuzzPattern; ts: number } | null = null;
	private sending = { accept: false, status: false, rgb: false };
	private seeding = false;
	private testWaiters = new Set<TestWaiter>();
	private staffListeners = new Set<(active: boolean) => void>();

	start(): void {
		if (this.started) return;
		this.started = true;
		const d = daemon();
		d.subscribe((m) => this.onMessage(m));
		onSettings(() => this.evaluate());
		onProducts(() => this.evaluate());
		setInterval(() => this.tick(), TICK_MS).unref?.();
		this.tick();
	}

	get screenCount(): number {
		return this.screens;
	}

	/** A customer screen opened its stream. Returns the release function. */
	addScreen(): () => void {
		this.screens++;
		this.evaluate();
		let released = false;
		return () => {
			if (released) return;
			released = true;
			this.screens = Math.max(0, this.screens - 1);
			this.evaluate();
		};
	}

	/** Staff signed in or out: re-check now instead of at the next tick. */
	staffChanged(signedIn = false): void {
		this.refreshStaff();
		if (signedIn) this.buzz('ok');
		this.evaluate();
	}

	/** Called when staff mode opens or closes (customer screens show why bills are paused). */
	onStaff(fn: (active: boolean) => void): () => void {
		this.staffListeners.add(fn);
		return () => this.staffListeners.delete(fn);
	}

	private refreshStaff(): void {
		const was = this.staffActive;
		try {
			this.staffActive = staffModeActive();
		} catch (e) {
			console.error('[brain] staff check failed:', (e as Error).message);
		}
		if (this.staffActive !== was) for (const fn of this.staffListeners) fn(this.staffActive);
	}

	private tick(): void {
		this.refreshStaff();
		const d = daemon();
		if (d.attached) void this.maybeSeed();
		this.evaluate();
	}

	private onMessage(m: BridgeMessage): void {
		const d = daemon();
		switch (m.type) {
			case 'snapshot':
				// Possibly a new daemon: it does not know what we asked for before.
				this.accept = null;
				this.leds = { status: null, rgb: null };
				if (d.attached) void this.maybeSeed();
				notifyProducts();
				break;
			case 'state':
				if (m.data.machine) {
					if (d.controllerState?.machine) ensureSlots(d.controllerState.machine.slots);
					notifyProducts();
				}
				if (m.data.connected && d.attached) void this.maybeSeed();
				break;
			case 'event':
				this.onEvent(m.data);
				break;
			case 'vend_recovered':
				if (m.data.result === 'ok') {
					decrementStock(m.data.slot);
					this.vendHealth(m.data.slot, 'ok');
				} else {
					// last_vend only says "failed", which the controller reports for motor faults.
					this.vendHealth(m.data.slot, 'fault', 'VEND FAILED (motor fault)', null);
				}
				break;
		}
		this.evaluate();
	}

	private onEvent(ev: ControllerEvent): void {
		switch (ev.t) {
			case 'bill':
				this.buzz('bill');
				break;
			case 'vend_ok':
				decrementStock(ev.slot);
				this.vendHealth(ev.slot, 'ok', null, 'ok');
				this.buzz('vend');
				break;
			case 'vend_failed':
				// A cancelled run (operator stop) says nothing about the slot.
				if (isMotorFault(ev.motor)) this.vendHealth(ev.slot, 'fault', ev.reason || motorText(ev.motor), ev.motor);
				this.buzz('error');
				break;
			case 'vend_start_failed':
				this.vendHealth(ev.slot, 'fault', `${motorText('start_failed')}${ev.reason ? ` (${ev.reason})` : ''}`, 'start_failed');
				break;
			case 'test_done':
				for (const w of this.testWaiters) {
					if (w.slot !== ev.slot) continue;
					clearTimeout(w.timer);
					this.testWaiters.delete(w);
					w.resolve({ ok: ev.ok, motor: ev.motor });
				}
				break;
		}
	}

	/** First run: copy the daemon's sample products into an empty table. */
	private async maybeSeed(): Promise<void> {
		if (this.seeding) return;
		const d = daemon();
		const machine = d.controllerState?.machine;
		if (productCount() > 0) {
			if (machine) ensureSlots(machine.slots);
			return;
		}
		this.seeding = true;
		try {
			const r = await d.request({ t: 'sample_products' });
			if (r?.t === 'sample_products_result' && Array.isArray(r.items)) {
				const n = seedIfEmpty(r.items as SampleItem[]);
				if (n > 0) {
					console.log(`[products] seeded ${n} slots from the sample products`);
					if (machine) ensureSlots(machine.slots);
					notifyProducts();
				}
			}
		} catch (e) {
			console.error('[products] seed failed:', (e as Error).message);
		} finally {
			this.seeding = false;
		}
	}

	// ---------- outputs ----------

	/** Which light cue applies now. */
	currentCue(): Cue {
		const d = daemon();
		if (!d.attached) return 'off';
		if (this.staffActive) return 'staff';
		const st = d.controllerState?.status;
		if (st?.state === 'fault') return 'fault';
		if (st && (st.state === 'starting' || st.state === 'vending' || st.state === 'testing')) return 'vending';
		if ((st?.credit ?? 0) > 0) return 'credit';
		return 'idle';
	}

	private rgbFor(cue: Cue): LedSpec {
		const lights = safeSettings().lights;
		if (cue === 'off' || !lights.light) return { target: 'rgb', mode: 'off' };
		const color = lights.colors[cue];
		switch (cue) {
			case 'idle':
				return { target: 'rgb', mode: 'pulse', color, period_ms: 3000 };
			case 'credit':
				return { target: 'rgb', mode: 'on', color };
			case 'vending':
				return { target: 'rgb', mode: 'blink', color, period_ms: 300 };
			case 'fault':
				return { target: 'rgb', mode: 'blink', color, period_ms: 1000 };
			case 'staff':
				return { target: 'rgb', mode: 'on', color };
		}
	}

	/** Bills only while a customer screen is up, staff mode is closed and something can be sold. */
	wantAccept(): boolean {
		const d = daemon();
		return d.attached && this.screens > 0 && !this.staffActive && hasSellable();
	}

	evaluate(): void {
		const d = daemon();
		if (!d.attached) return;
		let wantAccept = false;
		try {
			wantAccept = this.wantAccept();
		} catch (e) {
			console.error('[brain] accept check failed:', (e as Error).message);
		}
		if (wantAccept !== this.accept && !this.sending.accept) void this.sendAccept(wantAccept);

		this.cue = this.currentCue();
		this.sendLed({ target: 'status', mode: 'on' });
		this.sendLed(this.rgbFor(this.cue));
	}

	private async sendAccept(on: boolean): Promise<void> {
		this.sending.accept = true;
		try {
			const r = await daemon().request({ t: 'accept', on });
			if (r?.t === 'accept_result' && r.ok === true) this.accept = on;
		} finally {
			this.sending.accept = false;
		}
		// The wish may have changed while we waited.
		if (this.wantAcceptSafe() !== this.accept) setTimeout(() => this.evaluate(), 50);
	}

	private wantAcceptSafe(): boolean {
		try {
			return this.wantAccept();
		} catch {
			return false;
		}
	}

	private sendLed(spec: LedSpec): void {
		const t = spec.target;
		if (this.sending[t] || sameLed(this.leds[t], spec)) return;
		this.sending[t] = true;
		void daemon()
			.request({ t: 'led', ...spec })
			.then((r) => {
				if (r?.t === 'led_result' && r.ok === true) this.leds[t] = spec;
			})
			.finally(() => {
				this.sending[t] = false;
				// Something changed while the command was in flight: catch up.
				if (t === 'rgb' && !sameLed(this.leds.rgb, this.rgbFor(this.currentCue()))) setTimeout(() => this.evaluate(), 50);
			});
	}

	buzz(pattern: BuzzPattern): void {
		const d = daemon();
		if (!d.attached || !safeSettings().lights.sounds) return;
		this.lastBuzz = { pattern, ts: Date.now() };
		void d.request({ t: 'buzz', pattern });
	}

	/** A customer vend told us how the slot's motor is (see slot-health.ts). */
	vendHealth(slot: number, status: 'ok' | 'fault', reason: string | null = null, motor: string | null = null): void {
		try {
			if (recordHealth(slot, status, { reason, motor, source: 'vend' })) notifyProducts();
		} catch (e) {
			console.error('[health] write failed:', (e as Error).message);
		}
	}

	// ---------- staff commands ----------

	/** Run a slot's motor without a sale; waits for `test_done`. */
	async testMotor(slot: number): Promise<{ ok: boolean; err?: string; motor?: string }> {
		const d = daemon();
		if (!d.isConnected) return { ok: false, err: 'not_connected' };
		const done = new Promise<{ ok: boolean; motor: string } | null>((resolve) => {
			const w: TestWaiter = {
				slot,
				resolve,
				timer: setTimeout(() => {
					this.testWaiters.delete(w);
					resolve(null);
				}, TEST_TIMEOUT_MS)
			};
			this.testWaiters.add(w);
		});
		const r = await d.request({ t: 'test_motor', slot });
		if (!r || r.t !== 'test_motor_result' || r.ok !== true) {
			for (const w of this.testWaiters) if (w.slot === slot) {
				clearTimeout(w.timer);
				this.testWaiters.delete(w);
				w.resolve(null);
			}
			return { ok: false, err: String(r?.err ?? (r ? 'refused' : 'timeout')) };
		}
		const res = await done;
		if (!res) return { ok: false, err: 'timeout' };
		return res.ok ? { ok: true, motor: res.motor } : { ok: false, err: 'motor_fault', motor: res.motor };
	}
}

function sameLed(a: LedSpec | null, b: LedSpec): boolean {
	return !!a && a.mode === b.mode && (a.color ?? null) === (b.color ?? null) && (a.period_ms ?? null) === (b.period_ms ?? null);
}

function safeSettings() {
	try {
		return getSettings();
	} catch {
		return defaultSettings();
	}
}

const gb = globalThis as typeof globalThis & { __kioskBrain?: KioskBrain };

export function brain(): KioskBrain {
	const b = (gb.__kioskBrain ??= new KioskBrain());
	b.start();
	return b;
}
