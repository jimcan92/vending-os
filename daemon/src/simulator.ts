// A fake vmcu controller that speaks HOST_PROTOCOL v1 for dev and tests.
import {
	PROTO_VERSION,
	encodeFrame,
	parseLine,
	validateHostCommand,
	MAX_RX_JSON_BYTES,
	type HostCommand,
	type Item,
	type Machine,
	type Status,
	type VendRefusal,
	type VendState
} from './protocol.js';

export interface SimulatorOptions {
	/** Motor run time of a vend. Default 1500 ms. */
	vendMs?: number;
	/** Fault hold after a failed vend before `idle`. Default 800 ms. */
	faultHoldMs?: number;
	/** Slot whose vend ends in a motor fault (credit kept). Default 23; 0 = none. */
	failSlot?: number;
	/** Slot whose motor start is refused (`start_failed`). Default 0 = none. */
	startFailSlot?: number;
	/** Host liveness timeout. Default 5000 ms (spec). */
	livenessMs?: number;
	hostRequired?: boolean;
	/** Interval of chatter log lines (WiFi etc.). 0 = off. Default 0. */
	chatterMs?: number;
	fw?: string;
}

const ROWS = 6;
const COLS = 10;
const MAX_STOCK = 5;

// [name, size, price]
const PRODUCTS: [string, string, number][] = [
	['Coke', '500mL', 50],
	['Sprite', '500mL', 50],
	['Royal', '500mL', 50],
	['C2 Apple', '500mL', 50],
	['Nature Spring', '500mL', 50],
	['Gatorade', '500mL', 100],
	['Kopiko 78', '240mL', 50],
	['Zesto', '200mL', 50],
	['Piattos', '85g', 100],
	['Nova', '78g', 50],
	['Chippy', '110g', 50],
	['Oishi Prawn', '90g', 50],
	['Cream-O', '10s', 50],
	['SkyFlakes', '250g', 100],
	['Rebisco', '10s', 50],
	['Hansel', '10s', 50],
	['Boy Bawang', '100g', 50],
	['Clover Chips', '85g', 50],
	['Nissin Cup', '60g', 100],
	['Lucky Me Cup', '70g', 100]
];

/** Deterministic sample catalog: slots 5, 18, 31, 44, 57 sold out; slot 37 unavailable. */
export function sampleCatalog(): Item[] {
	const items: Item[] = [];
	for (let row = 1; row <= ROWS; row++) {
		for (let col = 1; col <= COLS; col++) {
			const slot = (row - 1) * COLS + col;
			const [name, size, price] = PRODUCTS[(slot - 1) % PRODUCTS.length]!;
			const stock = slot % 13 === 5 ? 0 : 1 + ((slot * 7) % MAX_STOCK);
			items.push({ slot, row, col, name, size, price, stock, available: slot !== 37 });
		}
	}
	return items;
}

const BOOT_LOG = [
	'ESP-ROM:esp32s3-20210327',
	'rst:0x1 (POWERON),boot:0x8 (SPI_FAST_FLASH_BOOT)',
	'[BOOT] vmcu v5.1 starting',
	'[NVS] 60 slots loaded',
	'[PULSE] acceptor ready ~ mode jumper=pulse' // contains '~' but not at start: still a log line
];

export class Simulator {
	readonly opts: Required<SimulatorOptions>;
	catalog: Item[] = sampleCatalog();
	credit = 0;
	state: VendState = 'idle';
	vendSlot = 0;
	attached = false;
	hostRequired: boolean;
	powered = false;
	/** Door switch (dev hook `setDoor`). */
	doorOpen = false;
	/** Frames the simulator could not decode (it logs `[HOST] bad frame`). */
	badFrames = 0;

	private seq = 0;
	private bootAt = Date.now();
	private lastCmdAt = 0;
	private out: (text: string) => void = () => {};
	private timers = new Set<NodeJS.Timeout>();
	private liveness: NodeJS.Timeout | null = null;
	private chatter: NodeJS.Timeout | null = null;

	constructor(opts: SimulatorOptions = {}) {
		this.opts = {
			vendMs: 1500,
			faultHoldMs: 800,
			failSlot: 23,
			startFailSlot: 0,
			livenessMs: 5000,
			hostRequired: false,
			chatterMs: 0,
			fw: 'sim-1.0.0',
			...opts
		};
		this.hostRequired = this.opts.hostRequired;
	}

	get machine(): Machine {
		return {
			proto: PROTO_VERSION,
			fw: this.opts.fw,
			board: 'v5.1',
			name: 'vmcu-sim',
			rows: ROWS,
			cols: COLS,
			slots: ROWS * COLS,
			max_stock: MAX_STOCK,
			acceptor: 'pulse'
		};
	}

	/** Whether the bill acceptor takes cash right now. */
	get accepting(): boolean {
		if (!this.powered) return false;
		if (this.state !== 'idle') return false; // motor running or fault hold
		if (this.hostRequired && !this.attached) return false;
		return true;
	}

	get status(): Status {
		return {
			credit: this.credit,
			state: this.state,
			slot: this.vendSlot,
			accepting: this.accepting,
			host_required: this.hostRequired,
			test_mode: false,
			uptime: Math.floor((Date.now() - this.bootAt) / 1000)
		};
	}

	setOutput(fn: (text: string) => void): void {
		this.out = fn;
	}

	// ---------------------------------------------------------------- power

	powerOn(reason = 'POWERON'): void {
		this.powerOff();
		this.powered = true;
		this.seq = 0;
		this.credit = 0;
		this.state = 'idle';
		this.vendSlot = 0;
		this.attached = false;
		this.bootAt = Date.now();
		for (const l of BOOT_LOG) this.log(l);
		this.send({ t: 'boot', fw: this.opts.fw, reason }, true);
		if (this.opts.chatterMs > 0) {
			let n = 0;
			this.chatter = setInterval(() => this.log(`[WIFI] rssi -${60 + (n++ % 7)} dBm`), this.opts.chatterMs);
		}
	}

	powerOff(): void {
		this.powered = false;
		this.attached = false;
		for (const t of this.timers) clearTimeout(t);
		this.timers.clear();
		if (this.liveness) clearInterval(this.liveness);
		if (this.chatter) clearInterval(this.chatter);
		this.liveness = this.chatter = null;
	}

	/** Simulate a controller reset (seq restarts at 1, credit lost, host detached). */
	reboot(reason = 'SW_RESET'): void {
		this.powerOn(reason);
	}

	// ---------------------------------------------------------------- dev/test hooks

	/** Feed a bill. Returns false if the acceptor is inhibited. */
	insertBill(amount: number): boolean {
		if (!Number.isInteger(amount) || amount <= 0) return false;
		if (!this.accepting) {
			this.log(`[PULSE] inhibited, bill P${amount} rejected`);
			return false;
		}
		this.log(`[PULSE] bill P${amount}`);
		this.credit += amount;
		this.send({ t: 'credit', credit: this.credit });
		return true;
	}

	/** Open or close the door switch → `door` event (proposed v1.1). */
	setDoor(open: boolean): void {
		if (this.doorOpen === open) return;
		this.doorOpen = open;
		this.log(`[DOOR] ${open ? 'open' : 'closed'}`);
		this.send({ t: 'door', open });
	}

	/** Change a slot outside a vend (web panel / refill) → `catalog_changed`. */
	editSlot(slot: number, patch: Partial<Omit<Item, 'slot' | 'row' | 'col'>>): void {
		const item = this.catalog[slot - 1];
		if (!item) throw new Error(`no slot ${slot}`);
		Object.assign(item, patch);
		this.log(`[WEB] slot ${slot} updated`);
		this.send({ t: 'catalog_changed', slot });
	}

	/** Pretend `n` frames were lost on the wire (the host should see a seq gap). */
	loseFrames(n: number): void {
		this.seq += n;
	}

	// ---------------------------------------------------------------- input

	receiveLine(line: string): void {
		if (!this.powered) return;
		const p = parseLine(line, MAX_RX_JSON_BYTES);
		if (p.kind === 'log') return this.consoleCommand(p.text.trim());
		if (p.kind === 'bad') return this.badFrame();
		const v = validateHostCommand(p.msg);
		if (!v.ok) {
			if (v.id === null) return this.badFrame(); // nothing to ack against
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
			const fresh = !this.attached;
			if (fresh) {
				this.attached = true;
				this.log('[HOST] attached');
				this.startLiveness();
			}
			this.ackOk(cmd.id, { machine: this.machine });
			// Proposed v1.1: report an open door right after attach.
			if (fresh && this.doorOpen) this.send({ t: 'door', open: true });
			return;
		}
		if (!this.attached) return this.ackErr(cmd.id, 'not_attached');
		switch (cmd.t) {
			case 'ping':
				return this.ackOk(cmd.id, {});
			case 'get_status':
				return this.ackOk(cmd.id, { status: this.status });
			case 'get_catalog':
				return this.ackOk(cmd.id, { items: this.catalog.map((i) => ({ ...i })) });
			case 'vend':
				return this.vend(cmd.id, cmd.slot);
		}
	}

	private vendCheck(slot: number): VendRefusal | null {
		const item = this.catalog[slot - 1];
		if (!item || slot < 1) return 'invalid_slot';
		if (item.price <= 0) return 'invalid_price';
		if (this.credit < item.price) return 'no_credit';
		if (this.state !== 'idle') return 'busy';
		if (!item.available) return 'unavailable';
		if (item.stock <= 0) return 'sold_out';
		return null;
	}

	private vend(id: number, slot: number): void {
		const refusal = this.vendCheck(slot);
		if (refusal) {
			this.log(`[VEND] slot ${slot} refused: ${refusal}`);
			return this.ackErr(id, refusal);
		}
		const item = this.catalog[slot - 1]!;
		if (slot === this.opts.startFailSlot) {
			this.log(`[MOTOR] r${item.row}c${item.col} start refused (driver)`);
			// Firmware order: the ack goes out first, then the event.
			this.ackErr(id, 'start_failed');
			this.send({ t: 'vend_start_failed', slot });
			return;
		}
		this.state = 'starting';
		this.vendSlot = slot;
		this.ackOk(id, { slot });
		this.log(`[VEND] slot ${slot} start, price P${item.price}`);
		this.state = 'vending';
		this.send({ t: 'vend_started', slot, price: item.price });
		this.log(`[MOTOR] run r${item.row}c${item.col}`);
		this.later(this.opts.vendMs, () => {
			if (slot === this.opts.failSlot) {
				this.state = 'fault';
				const reason = 'NO MOTOR FEEDBACK';
				this.log(`[MOTOR] fault r${item.row}c${item.col}: ${reason}`);
				this.send({ t: 'vend_failed', slot, reason, motor: 'no-feedback', credit: this.credit });
				this.later(this.opts.faultHoldMs, () => this.toIdle(true));
				return;
			}
			this.credit -= item.price;
			item.stock -= 1;
			this.log(`[VEND] slot ${slot} ok, credit P${this.credit}`);
			// Firmware order: the deduction emits a credit event before vend_ok.
			this.send({ t: 'credit', credit: this.credit });
			this.send({ t: 'vend_ok', slot, price: item.price, credit: this.credit, stock: item.stock });
			this.toIdle(false);
		});
	}

	private toIdle(afterFault: boolean): void {
		this.state = 'idle';
		this.vendSlot = 0;
		this.send({ t: 'idle', after_fault: afterFault });
	}

	private consoleCommand(cmd: string): void {
		if (cmd === '') return;
		const m = /^host require (on|off)$/.exec(cmd);
		if (m) {
			this.hostRequired = m[1] === 'on';
			this.log(`[CONSOLE] host_required ${this.hostRequired ? 'on' : 'off'} (saved)`);
			return;
		}
		this.log(`[CONSOLE] unknown command: ${cmd}`);
	}

	// ---------------------------------------------------------------- liveness

	private startLiveness(): void {
		if (this.liveness) clearInterval(this.liveness);
		const tick = Math.max(10, Math.floor(this.opts.livenessMs / 10));
		this.liveness = setInterval(() => {
			if (this.attached && Date.now() - this.lastCmdAt > this.opts.livenessMs) {
				this.attached = false;
				this.log('[HOST] lost');
				if (this.hostRequired) this.log('[PULSE] acceptor inhibited (host required)');
				if (this.liveness) clearInterval(this.liveness);
				this.liveness = null;
			}
		}, tick);
	}

	// ---------------------------------------------------------------- output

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
		// t first, then seq, as in the spec examples.
		const { t, ...rest } = frame;
		this.out(encodeFrame({ t, seq: this.seq, ...rest }, MAX_RX_JSON_BYTES) + '\r\n');
	}
}
