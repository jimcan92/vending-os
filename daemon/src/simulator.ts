// A fake vmcu controller that speaks HOST_PROTOCOL v2 for dev and tests.
// It is an I/O controller only: credit (kept in a simulated NVS), bill acceptor, motors,
// LEDs, buzzer and the door switch. No products: the host sends the price with each vend.
import { EventEmitter } from 'node:events';
import {
	PROTO_VERSION,
	MAX_PRICE,
	encodeFrame,
	parseLine,
	validateHostCommand,
	MAX_RX_JSON_BYTES,
	type BuzzSpec,
	type HostCommand,
	type LastVend,
	type LastVendResult,
	type LedMode,
	type LedSpec,
	type Machine,
	type MotorState,
	type Status,
	type Tone
} from './protocol.js';

export interface SimulatorOptions {
	/** Motor run time of a vend or test. Default 1500 ms. */
	vendMs?: number;
	/** Fault hold after a failed run before `idle`. Default 800 ms. */
	faultHoldMs?: number;
	/** Slot whose motor faults (`vend_failed` / `test_done ok:false`). Default 23; 0 = none. */
	failSlot?: number;
	/** Slot the motor supervisor refuses up front: ack `start_failed`. Default 0 = none. */
	startFailSlot?: number;
	/** Slot whose vend is acked, then refused by the supervisor: `vend_start_failed`. Default 0 = none. */
	lateStartFailSlot?: number;
	/** Host liveness timeout. Default 5000 ms (spec). */
	livenessMs?: number;
	/** Interval of chatter log lines (WiFi etc.). 0 = off. Default 0. */
	chatterMs?: number;
	fw?: string;
}

const ROWS = 6;
const COLS = 10;
const SLOTS = ROWS * COLS;

export const BUZZ_PATTERN_TONES: Record<string, Tone[]> = {
	ok: [[2000, 80]],
	bill: [[2000, 80], [0, 60], [2600, 120]],
	vend: [[1500, 100], [0, 50], [2000, 100], [0, 50], [2500, 150]],
	error: [[400, 300], [0, 100], [400, 300]],
	attention: [[3000, 100], [0, 100], [3000, 100], [0, 100], [3000, 100]]
};

/** The offline light: slow red pulse on the RGB LED, status LED off. */
export const OFFLINE_RGB = { mode: 'pulse' as LedMode, color: '#FF0000', period_ms: 3000 };

export interface LedState {
	mode: LedMode;
	color: string;
	period_ms: number;
}

/** What the SIM panel shows: the controller's outputs and a few internals. */
export interface SimState {
	powered: boolean;
	attached: boolean;
	credit: number;
	/** Credit as saved in the simulated NVS (survives `reboot`). */
	nvs_credit: number;
	accepting: boolean;
	/** The host asked for acceptance (`accept {on:true}`) since it attached. */
	accept_wish: boolean;
	door_open: boolean;
	state: MotorState;
	slot: number;
	/** The offline light is showing (no host, or no `led` command since attach). */
	offline: boolean;
	/** Slot whose motor faults on every run (0 = none); changed with `sim_fail`. */
	fail_slot: number;
	leds: { status: LedState; rgb: LedState };
	/** Buzzer: the sound playing now, or null. `until` is epoch ms. */
	buzz: { pattern: string | null; tones: Tone[]; until: number } | null;
}

export type SimulatorEvents = { change: [state: SimState] };

const BOOT_LOG = [
	'ESP-ROM:esp32s3-20210327',
	'rst:0x1 (POWERON),boot:0x8 (SPI_FAST_FLASH_BOOT)',
	'[BOOT] vmcu v5.1 starting (host protocol v2)',
	'[PULSE] acceptor ready ~ mode jumper=pulse' // contains '~' but not at start: still a log line
];

export class Simulator extends EventEmitter<SimulatorEvents> {
	readonly opts: Required<SimulatorOptions>;
	credit = 0;
	/** Simulated NVS: survives `reboot()` and power cycles of this instance. */
	readonly nvs = { credit: 0 };
	state: MotorState = 'idle';
	vendSlot = 0;
	attached = false;
	powered = false;
	/** Door switch (dev hook `setDoor`). */
	doorOpen = false;
	/** Host's `accept` wish since the last hello; cleared on hello and on detach. */
	acceptWish = false;
	lastVend: LastVend | null = null;
	ledStatus: LedState = { mode: 'off', color: '#FFFFFF', period_ms: 1000 };
	ledRgb: LedState = { ...OFFLINE_RGB };
	offline = true;
	buzz: SimState['buzz'] = null;
	/** Frames the simulator could not decode (it logs `[HOST] bad frame`). */
	badFrames = 0;

	private accepting_ = false;
	private drop = 0;
	private dropTypes: string[] = [];
	private seq = 0;
	private bootAt = Date.now();
	private lastCmdAt = 0;
	private out: (text: string) => void = () => {};
	private timers = new Set<NodeJS.Timeout>();
	private buzzTimer: NodeJS.Timeout | null = null;
	private liveness: NodeJS.Timeout | null = null;
	private chatter: NodeJS.Timeout | null = null;

	constructor(opts: SimulatorOptions = {}) {
		super();
		this.opts = {
			vendMs: 1500,
			faultHoldMs: 800,
			failSlot: 23,
			startFailSlot: 0,
			lateStartFailSlot: 0,
			livenessMs: 5000,
			chatterMs: 0,
			fw: 'sim-2.0.0',
			...opts
		};
	}

	get machine(): Machine {
		return {
			proto: PROTO_VERSION,
			fw: this.opts.fw,
			board: 'v5.1',
			name: 'vmcu-sim',
			rows: ROWS,
			cols: COLS,
			slots: SLOTS,
			acceptor: 'pulse',
			door_sensor: true
		};
	}

	/** Whether the bill acceptor takes cash right now (spec: all rules must hold). */
	get accepting(): boolean {
		return this.accepting_;
	}

	get status(): Status {
		return {
			credit: this.credit,
			state: this.state,
			slot: this.vendSlot,
			accepting: this.accepting_,
			door_open: this.doorOpen,
			uptime: Math.floor((Date.now() - this.bootAt) / 1000),
			wifi: { connected: true, ip: '192.168.1.40' },
			last_vend: this.lastVend ? { ...this.lastVend } : null
		};
	}

	get simState(): SimState {
		return {
			powered: this.powered,
			attached: this.attached,
			credit: this.credit,
			nvs_credit: this.nvs.credit,
			accepting: this.accepting_,
			accept_wish: this.acceptWish,
			door_open: this.doorOpen,
			state: this.state,
			slot: this.vendSlot,
			offline: this.offline,
			fail_slot: this.opts.failSlot,
			leds: { status: { ...this.ledStatus }, rgb: { ...this.ledRgb } },
			buzz: this.buzz ? { ...this.buzz, tones: this.buzz.tones.map((t) => [...t] as Tone) } : null
		};
	}

	setOutput(fn: (text: string) => void): void {
		this.out = fn;
	}

	// ---------------------------------------------------------------- power

	powerOn(reason = 'poweron'): void {
		this.powerOff();
		this.powered = true;
		this.seq = 0;
		this.credit = this.nvs.credit; // restored from flash
		this.state = 'idle';
		this.vendSlot = 0;
		this.attached = false;
		this.acceptWish = false;
		this.accepting_ = false;
		this.lastVend = null;
		this.bootAt = Date.now();
		this.showOffline();
		for (const l of BOOT_LOG) this.log(l);
		this.log(`[NVS] credit P${this.credit} restored`);
		this.send({ t: 'boot', fw: this.opts.fw, reason, credit: this.credit }, true);
		if (this.opts.chatterMs > 0) {
			let n = 0;
			this.chatter = setInterval(() => this.log(`[WIFI] rssi -${60 + (n++ % 7)} dBm`), this.opts.chatterMs);
		}
		this.changed();
	}

	powerOff(): void {
		this.powered = false;
		this.attached = false;
		this.accepting_ = false;
		for (const t of this.timers) clearTimeout(t);
		this.timers.clear();
		this.stopBuzz();
		if (this.liveness) clearInterval(this.liveness);
		if (this.chatter) clearInterval(this.chatter);
		this.liveness = this.chatter = null;
	}

	/** Simulate a controller reset: seq restarts at 1, host detached, credit restored from NVS. */
	reboot(reason = 'software'): void {
		this.powerOn(reason);
	}

	// ---------------------------------------------------------------- dev/test hooks

	/** Feed a bill. Returns false if the acceptor is inhibited. */
	insertBill(amount: number): boolean {
		if (!this.powered || !Number.isInteger(amount) || amount <= 0) return false;
		if (!this.accepting_) {
			this.log(`[PULSE] inhibited, bill P${amount} rejected`);
			return false;
		}
		this.log(`[PULSE] bill P${amount}`);
		this.setCredit(this.credit + amount);
		this.send({ t: 'bill', amount });
		this.send({ t: 'credit', credit: this.credit, source: 'bill' });
		this.changed();
		return true;
	}

	/** Make every run of `slot` end in a motor fault from now on (0 = no faulty slot). */
	setFailSlot(slot: number): void {
		if (this.opts.failSlot === slot) return;
		this.opts.failSlot = slot;
		this.log(`[SIM] fault slot ${slot === 0 ? 'none' : slot}`);
		this.changed();
	}

	/** Open or close the door switch → `door` event; an open door inhibits the acceptor. */
	setDoor(open: boolean): void {
		if (this.doorOpen === open) return;
		this.doorOpen = open;
		if (!this.powered) return;
		this.log(`[DOOR] ${open ? 'open' : 'closed'}`);
		this.send({ t: 'door', open });
		this.updateAccepting();
		this.changed();
	}

	/** Pretend `n` frames were lost on the wire (the host should see a seq gap). */
	loseFrames(n: number): void {
		this.seq += n;
	}

	/**
	 * Lose frames on the wire (seq still advances, so the host sees a gap): the next `n`
	 * frames, or the next frame of each listed type.
	 */
	dropFrames(what: number | string[]): void {
		if (typeof what === 'number') this.drop = what;
		else for (const t of what) this.dropTypes.push(t);
	}

	// ---------------------------------------------------------------- input

	receiveLine(line: string): void {
		if (!this.powered) return;
		const p = parseLine(line, MAX_RX_JSON_BYTES);
		if (p.kind === 'log') return this.consoleCommand(p.text.trim());
		if (p.kind === 'bad') return this.badFrame();
		const v = validateHostCommand(p.msg);
		if (!v.ok) {
			if (v.id === null) return this.ackErr(0, 'bad_command'); // spec: id 0 when the id itself is bad
			this.touch();
			return this.ackErr(v.id, 'bad_command');
		}
		this.touch();
		this.handle(v.cmd);
	}

	private badFrame(): void {
		this.badFrames++;
		this.log('[HOST] bad frame');
	}

	private touch(): void {
		this.lastCmdAt = Date.now();
	}

	private handle(cmd: HostCommand): void {
		if (cmd.t === 'hello') {
			if (cmd.proto !== PROTO_VERSION) return this.ackErr(cmd.id, 'proto');
			if (!this.attached) {
				this.attached = true;
				this.log('[HOST] attached');
			}
			this.startLiveness();
			this.ackOk(cmd.id, { machine: this.machine });
			// Acceptance starts off after every hello.
			this.acceptWish = false;
			this.updateAccepting();
			this.changed();
			return;
		}
		if (!this.attached) return this.ackErr(cmd.id, 'not_attached');
		switch (cmd.t) {
			case 'ping':
				return this.ackOk(cmd.id, {});
			case 'get_status':
				return this.ackOk(cmd.id, { status: this.status });
			case 'vend':
				return this.vend(cmd.id, cmd.slot, cmd.price);
			case 'test_motor':
				return this.testMotor(cmd.id, cmd.slot);
			case 'accept':
				this.acceptWish = cmd.on;
				this.log(`[HOST] accept ${cmd.on ? 'on' : 'off'}`);
				this.ackOk(cmd.id, { accepting: this.computeAccepting() });
				this.updateAccepting();
				this.changed();
				return;
			case 'led':
				this.setLed(cmd);
				this.ackOk(cmd.id, {});
				this.changed();
				return;
			case 'buzz':
				this.ackOk(cmd.id, {});
				this.playBuzz(cmd);
				return;
			case 'clear_credit':
				return this.clearCredit(cmd.id, cmd.reason);
		}
	}

	// ---------------------------------------------------------------- motors

	private vend(id: number, slot: number, price: number): void {
		const refusal =
			slot < 1 || slot > SLOTS
				? 'invalid_slot'
				: price <= 0 || price > MAX_PRICE
					? 'invalid_price'
					: this.state !== 'idle'
						? 'busy'
						: this.doorOpen
							? 'door_open'
							: this.credit < price
								? 'no_credit'
								: slot === this.opts.startFailSlot
									? 'start_failed'
									: null;
		if (refusal) {
			this.log(`[VEND] slot ${slot} P${price} refused: ${refusal}`);
			if (refusal === 'start_failed') this.recordLast(slot, price, 'start_failed');
			return this.ackErr(id, refusal);
		}
		this.state = 'starting';
		this.vendSlot = slot;
		this.ackOk(id, { slot, price });
		this.updateAccepting();
		this.changed();
		this.log(`[VEND] slot ${slot} start, price P${price} (P${price} reserved)`);
		if (slot === this.opts.lateStartFailSlot) {
			this.later(Math.min(50, this.opts.vendMs), () => {
				this.log(`[MOTOR] ${rc(slot)} start refused (driver)`);
				this.send({ t: 'vend_start_failed', slot, reason: 'driver' });
				this.recordLast(slot, price, 'start_failed');
				this.toIdle(false);
			});
			return;
		}
		this.state = 'vending';
		this.send({ t: 'vend_started', slot, price });
		this.log(`[MOTOR] run ${rc(slot)}`);
		this.changed();
		this.later(this.opts.vendMs, () => {
			if (slot === this.opts.failSlot) {
				this.state = 'fault';
				const reason = 'NO MOTOR FEEDBACK';
				this.log(`[MOTOR] fault ${rc(slot)}: ${reason}`);
				this.send({ t: 'vend_failed', slot, reason, motor: 'no-feedback', credit: this.credit });
				this.recordLast(slot, price, 'failed');
				this.changed();
				this.later(this.opts.faultHoldMs, () => this.toIdle(true));
				return;
			}
			this.setCredit(this.credit - price); // saved to NVS before vend_ok
			this.log(`[VEND] slot ${slot} ok, credit P${this.credit}`);
			this.send({ t: 'credit', credit: this.credit, source: 'vend' });
			this.send({ t: 'vend_ok', slot, price, credit: this.credit });
			this.recordLast(slot, price, 'ok');
			this.toIdle(false);
		});
	}

	private testMotor(id: number, slot: number): void {
		const refusal =
			slot < 1 || slot > SLOTS
				? 'invalid_slot'
				: this.state !== 'idle'
					? 'busy'
					: slot === this.opts.startFailSlot
						? 'start_failed'
						: null;
		if (refusal) {
			this.log(`[TEST] slot ${slot} refused: ${refusal}`);
			return this.ackErr(id, refusal);
		}
		// Allowed with the door open (staff test with the door open). No credit involved.
		this.state = 'testing';
		this.vendSlot = slot;
		this.ackOk(id, { slot });
		this.updateAccepting();
		this.log(`[TEST] slot ${slot}, run ${rc(slot)}`);
		this.changed();
		this.later(this.opts.vendMs, () => {
			if (slot === this.opts.failSlot) {
				this.state = 'fault';
				this.log(`[MOTOR] fault ${rc(slot)}: NO MOTOR FEEDBACK`);
				this.send({ t: 'test_done', slot, ok: false, motor: 'no-feedback' });
				this.recordLast(slot, 0, 'test_failed');
				this.changed();
				this.later(this.opts.faultHoldMs, () => this.toIdle(true));
				return;
			}
			this.log(`[TEST] slot ${slot} ok`);
			this.send({ t: 'test_done', slot, ok: true, motor: 'ok' });
			this.recordLast(slot, 0, 'test_ok');
			this.toIdle(false);
		});
	}

	private toIdle(afterFault: boolean): void {
		this.state = 'idle';
		this.vendSlot = 0;
		this.send({ t: 'idle', after_fault: afterFault });
		this.updateAccepting();
		this.changed();
	}

	/** `seq` is the seq of the frame that reported the result (the last seq used if detached). */
	private recordLast(slot: number, price: number, result: LastVendResult): void {
		this.lastVend = { slot, price, result, seq: this.seq };
	}

	// ---------------------------------------------------------------- credit

	private setCredit(v: number): void {
		this.credit = Math.max(0, v);
		this.nvs.credit = this.credit; // NVS write on every change
	}

	private clearCredit(id: number, reason: string): void {
		if (this.state !== 'idle') return this.ackErr(id, 'busy');
		const cleared = this.credit;
		this.setCredit(0);
		this.log(`[CREDIT] cleared P${cleared}: ${reason}`);
		this.ackOk(id, { cleared });
		if (cleared !== 0) this.send({ t: 'credit', credit: 0, source: 'clear' });
		this.changed();
	}

	// ---------------------------------------------------------------- acceptor

	private computeAccepting(): boolean {
		return this.powered && this.attached && this.acceptWish && this.state === 'idle' && !this.doorOpen;
	}

	/** Recompute; on a change log it and send an `accepting` event (only while attached). */
	private updateAccepting(): void {
		const now = this.computeAccepting();
		if (now === this.accepting_) return;
		this.accepting_ = now;
		this.log(`[PULSE] acceptor ${now ? 'enabled' : 'inhibited'}`);
		this.send({ t: 'accepting', accepting: now });
	}

	// ---------------------------------------------------------------- LEDs / buzzer

	private showOffline(): void {
		this.offline = true;
		this.ledStatus = { ...this.ledStatus, mode: 'off' };
		this.ledRgb = { ...OFFLINE_RGB };
	}

	private setLed(spec: LedSpec): void {
		const period_ms = spec.period_ms ?? 1000;
		if (spec.target === 'status') {
			const mode = spec.mode === 'pulse' ? 'blink' : spec.mode; // status LED cannot breathe
			this.ledStatus = { mode, color: '#FFFFFF', period_ms };
		} else {
			this.ledRgb = { mode: spec.mode, color: (spec.color ?? '#FFFFFF').toUpperCase(), period_ms };
		}
		this.offline = false;
		this.log(`[LED] ${spec.target} ${spec.mode}`);
	}

	private playBuzz(spec: BuzzSpec): void {
		this.stopBuzz();
		const pattern = 'pattern' in spec ? spec.pattern : null;
		const tones = pattern ? BUZZ_PATTERN_TONES[pattern]! : (spec as { tones: Tone[] }).tones;
		const ms = tones.reduce((a, [, d]) => a + d, 0);
		this.buzz = { pattern, tones: tones.map((t) => [...t] as Tone), until: Date.now() + ms };
		this.buzzTimer = setTimeout(() => {
			this.buzzTimer = null;
			this.buzz = null;
			this.changed();
		}, ms);
		this.changed();
	}

	private stopBuzz(): void {
		if (this.buzzTimer) clearTimeout(this.buzzTimer);
		this.buzzTimer = null;
		this.buzz = null;
	}

	// ---------------------------------------------------------------- console

	private consoleCommand(cmd: string): void {
		if (cmd === '') return;
		if (/^wifi set \S+ \S+/.test(cmd)) return this.log('[CONSOLE] wifi credentials saved');
		if (/^ota password \S+/.test(cmd)) return this.log('[CONSOLE] OTA password saved');
		this.log(`[CONSOLE] unknown command: ${cmd}`);
	}

	// ---------------------------------------------------------------- liveness

	private startLiveness(): void {
		if (this.liveness) clearInterval(this.liveness);
		const tick = Math.max(10, Math.floor(this.opts.livenessMs / 10));
		this.liveness = setInterval(() => {
			if (this.attached && Date.now() - this.lastCmdAt > this.opts.livenessMs) this.detach();
		}, tick);
	}

	private detach(): void {
		this.attached = false;
		this.acceptWish = false;
		this.log('[HOST] lost');
		this.updateAccepting(); // no event: not attached any more
		this.showOffline();
		if (this.liveness) clearInterval(this.liveness);
		this.liveness = null;
		this.changed();
	}

	// ---------------------------------------------------------------- output

	private changed(): void {
		if (this.listenerCount('change') > 0) this.emit('change', this.simState);
	}

	private later(ms: number, fn: () => void): void {
		const t = setTimeout(() => {
			this.timers.delete(t);
			if (this.powered) fn();
		}, ms);
		this.timers.add(t);
	}

	private log(text: string): void {
		if (this.powered) this.out(text + '\r\n');
	}

	private ackOk(id: number, payload: Record<string, unknown>): void {
		this.send({ t: 'ack', id, ok: true, ...payload }, true);
	}

	private ackErr(id: number, err: string): void {
		this.send({ t: 'ack', id, ok: false, err }, true);
	}

	/** Events go out only while attached (except boot); acks always. */
	private send(frame: { t: string } & Record<string, unknown>, always = false): void {
		if (!this.powered || (!always && !this.attached)) return;
		this.seq += 1;
		if (this.drop > 0) {
			this.drop--;
			return;
		}
		const di = this.dropTypes.indexOf(frame.t);
		if (di >= 0) {
			this.dropTypes.splice(di, 1);
			return;
		}
		// t first, then seq, as in the spec examples.
		const { t, ...rest } = frame;
		this.out(encodeFrame({ t, seq: this.seq, ...rest }) + '\r\n');
	}
}

function rc(slot: number): string {
	return `r${Math.ceil(slot / COLS)}c${((slot - 1) % COLS) + 1}`;
}
