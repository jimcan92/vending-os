// Client for the vmcu controller: attach, liveness, ack matching, resync, state mirror.
import { EventEmitter } from 'node:events';
import {
	PROTO_VERSION,
	encodeFrame,
	parseLine,
	validateControllerFrame,
	type Ack,
	type AckOk,
	type CommandBody,
	type ControllerEvent,
	type HostCommand,
	type Item,
	type Machine,
	type Status
} from './protocol.js';
import type { LineTransport } from './transport.js';

export interface ControllerState {
	/** Transport open (cable plugged, port open). */
	linkOpen: boolean;
	/** `hello` acked: the controller treats us as attached. */
	connected: boolean;
	machine: Machine | null;
	status: Status | null;
	catalog: Item[];
	lastError: string | null;
	/** Bad frames received (CRC/JSON/field errors). */
	badFrames: number;
	/**
	 * Door switch from `door` events (proposed v1.1; only the simulator sends them today).
	 * null = unknown (no event since attach), treated as closed.
	 */
	door: { open: boolean } | null;
}

export type StateKey = keyof ControllerState;

export type ControllerEvents = {
	/** State mirror changed; `keys` lists the top-level keys that changed. */
	change: [state: ControllerState, keys: StateKey[]];
	/** A validated controller event frame (credit, vend_ok, …). */
	event: [ev: ControllerEvent];
	/** Every frame on the wire, both directions (for the store). */
	frame: [dir: 'rx' | 'tx', msg: Record<string, unknown>, raw: string];
	log: [text: string];
	/** A host-requested vend was refused or could not be sent. */
	vend_refused: [slot: number, err: string];
	bad: [reason: string, raw: string];
};

export interface ControllerOptions {
	pingMs?: number;
	ackTimeoutMs?: number;
	helloRetryMs?: number;
	/** Consecutive ping timeouts before we consider ourselves detached. */
	maxMissedPings?: number;
}

export class CommandError extends Error {
	constructor(
		readonly code: string,
		readonly cmd: string
	) {
		super(`${cmd}: ${code}`);
	}
}

type Pending = { t: string; resolve: (a: AckOk) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

export class Controller extends EventEmitter<ControllerEvents> {
	readonly opts: Required<ControllerOptions>;
	private s: ControllerState = {
		linkOpen: false,
		connected: false,
		machine: null,
		status: null,
		catalog: [],
		lastError: null,
		badFrames: 0,
		door: null
	};
	private nextId = 1;
	private pending = new Map<number, Pending>();
	private lastSeq: number | null = null;
	private helloInFlight = false;
	private helloTimer: NodeJS.Timeout | null = null;
	private pingTimer: NodeJS.Timeout | null = null;
	private missedPings = 0;
	private resyncing = false;
	private resyncAgain = false;
	private catalogPending = false;
	private catalogAgain = false;
	private running = false;

	constructor(
		private readonly transport: LineTransport,
		opts: ControllerOptions = {}
	) {
		super();
		this.opts = { pingMs: 1000, ackTimeoutMs: 3000, helloRetryMs: 2000, maxMissedPings: 2, ...opts };
	}

	get state(): ControllerState {
		return this.s;
	}

	start(): void {
		if (this.running) return;
		this.running = true;
		this.transport.on('open', this.onOpen);
		this.transport.on('close', this.onClose);
		this.transport.on('line', this.onLine);
		this.transport.on('error', this.onError);
		this.transport.start();
		if (this.transport.isOpen) this.onOpen();
	}

	async stop(): Promise<void> {
		if (!this.running) return;
		this.running = false;
		this.clearTimers();
		this.failPending('stopped');
		this.transport.off('open', this.onOpen);
		this.transport.off('close', this.onClose);
		this.transport.off('line', this.onLine);
		this.transport.off('error', this.onError);
		await this.transport.stop();
		this.patch({ linkOpen: false, connected: false });
	}

	/** Send a command and wait for its ack. Rejects with CommandError on ok:false/timeout. */
	send<C extends CommandBody>(body: C): Promise<AckOk> {
		const id = this.allocId();
		const cmd = { ...body, id } as HostCommand;
		let line: string;
		try {
			line = encodeFrame(cmd);
		} catch {
			return Promise.reject(new CommandError('encode', body.t));
		}
		return new Promise<AckOk>((resolve, reject) => {
			if (!this.transport.writeLine(line)) {
				reject(new CommandError('disconnected', body.t));
				return;
			}
			this.emit('frame', 'tx', cmd, line);
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new CommandError('timeout', body.t));
			}, this.opts.ackTimeoutMs);
			this.pending.set(id, { t: body.t, resolve, reject, timer });
		});
	}

	/** Ask the controller to vend. Resolves with the ack (ok or refusal), never rejects. */
	async vend(slot: number): Promise<{ ok: true; slot: number } | { ok: false; err: string }> {
		let err: string;
		if (!this.s.connected) err = 'not_connected';
		else {
			try {
				await this.send({ t: 'vend', slot });
				return { ok: true, slot };
			} catch (e) {
				err = e instanceof CommandError ? e.code : String(e);
			}
		}
		this.emit('vend_refused', slot, err);
		return { ok: false, err };
	}

	/** Re-read status and catalog. Coalesces overlapping calls. */
	async resync(): Promise<void> {
		if (this.resyncing) {
			this.resyncAgain = true;
			return;
		}
		this.resyncing = true;
		try {
			do {
				this.resyncAgain = false;
				const st = await this.send({ t: 'get_status' });
				if (st.status) this.patch({ status: st.status });
				await this.refreshCatalog();
			} while (this.resyncAgain && this.s.connected);
		} catch (e) {
			this.setError(`resync failed: ${(e as Error).message}`);
		} finally {
			this.resyncing = false;
		}
	}

	// ---------------------------------------------------------------- transport handlers

	private onOpen = (): void => {
		this.lastSeq = null;
		this.patch({ linkOpen: true });
		this.attach();
	};

	private onClose = (reason: string): void => {
		this.clearTimers();
		this.helloInFlight = false;
		this.failPending('disconnected');
		this.lastSeq = null;
		this.patch({ linkOpen: false, connected: false, lastError: `link closed: ${reason}` });
	};

	private onError = (err: Error): void => {
		this.setError(err.message);
	};

	private onLine = (line: string): void => {
		const p = parseLine(line);
		if (p.kind === 'log') {
			if (p.text !== '') this.emit('log', p.text);
			return;
		}
		if (p.kind === 'bad') return this.badFrame(p.reason, line);
		const f = validateControllerFrame(p.msg);
		if (!f) return this.badFrame(`invalid ${p.msg.t} frame`, line);
		this.emit('frame', 'rx', p.msg, line);

		// seq tracking: gap → resync; lower (or equal) → controller rebooted.
		const prev = this.lastSeq;
		this.lastSeq = f.seq;
		let rebooted = f.t === 'boot';
		let gap = false;
		if (prev !== null) {
			if (f.seq <= prev) rebooted = true;
			else if (f.seq > prev + 1) gap = true;
		}

		if (f.t === 'ack') this.onAck(f);
		else this.onEvent(f);

		if (rebooted) this.onReboot(prev === null ? 'controller booted' : 'controller rebooted');
		else if (gap && this.s.connected) {
			this.setError(`seq gap ${prev} → ${f.seq}, resyncing`);
			void this.resync();
		}
	};

	private badFrame(reason: string, raw: string): void {
		this.patch({ badFrames: this.s.badFrames + 1 });
		this.emit('bad', reason, raw);
	}

	private onAck(a: Ack): void {
		const p = this.pending.get(a.id);
		if (!p) return; // late ack after timeout
		this.pending.delete(a.id);
		clearTimeout(p.timer);
		if (a.ok) p.resolve(a);
		else {
			if (a.err === 'not_attached') this.onDetached('controller says not attached');
			p.reject(new CommandError(a.err, p.t));
		}
	}

	private onEvent(ev: ControllerEvent): void {
		const st = this.s.status;
		switch (ev.t) {
			case 'credit':
				if (st) this.patch({ status: { ...st, credit: ev.credit } });
				break;
			case 'vend_started':
				if (st) this.patch({ status: { ...st, state: 'vending', slot: ev.slot, accepting: false } });
				break;
			case 'vend_start_failed':
				this.setError(`vend start failed on slot ${ev.slot}`);
				break;
			case 'vend_ok': {
				if (st) this.patch({ status: { ...st, credit: ev.credit } });
				const catalog = this.s.catalog.map((i) => (i.slot === ev.slot ? { ...i, stock: ev.stock } : i));
				this.patch({ catalog });
				break;
			}
			case 'vend_failed':
				if (st) this.patch({ status: { ...st, state: 'fault', credit: ev.credit } });
				this.setError(`vend failed on slot ${ev.slot}: ${ev.reason} (${ev.motor})`);
				break;
			case 'idle':
				// `accepting` depends on host_required etc.; re-read status to be exact.
				if (st) this.patch({ status: { ...st, state: 'idle', slot: 0 } });
				void this.refreshStatus();
				break;
			case 'catalog_changed':
				void this.refreshCatalog().catch((e) => this.setError(`get_catalog: ${(e as Error).message}`));
				break;
			case 'door':
				this.patch({ door: { open: ev.open } });
				break;
			case 'boot':
				break; // handled as a reboot by onLine
		}
		this.emit('event', ev);
	}

	private onReboot(why: string): void {
		this.setError(why);
		this.onDetached(why);
	}

	/** We lost attachment: stop pinging, fail commands, say hello again. */
	private onDetached(why: string): void {
		if (this.s.connected) this.patch({ connected: false, lastError: why });
		// Door state is unknown until the controller reports it again.
		if (this.s.door) this.patch({ door: null });
		this.stopPing();
		this.attach();
	}

	// ---------------------------------------------------------------- attach / liveness

	private attach(): void {
		if (!this.running || this.helloInFlight || !this.transport.isOpen) return;
		if (this.helloTimer) clearTimeout(this.helloTimer);
		this.helloTimer = null;
		this.helloInFlight = true;
		this.send({ t: 'hello', proto: PROTO_VERSION })
			.then((ack) => {
				this.helloInFlight = false;
				if (!ack.machine) throw new CommandError('hello ack without machine', 'hello');
				this.missedPings = 0;
				this.patch({ connected: true, machine: ack.machine, lastError: null });
				this.startPing();
				void this.resync();
			})
			.catch((e: Error) => {
				this.helloInFlight = false;
				this.setError(`hello failed: ${e.message}`);
				if (this.running && this.transport.isOpen && !this.helloTimer) {
					this.helloTimer = setTimeout(() => {
						this.helloTimer = null;
						this.attach();
					}, this.opts.helloRetryMs);
				}
			});
	}

	private startPing(): void {
		this.stopPing();
		this.pingTimer = setInterval(() => {
			this.send({ t: 'ping' }).then(
				() => (this.missedPings = 0),
				(e: CommandError) => {
					if (e.code !== 'timeout') return;
					if (++this.missedPings >= this.opts.maxMissedPings) {
						this.missedPings = 0;
						this.onDetached('controller not answering pings');
					}
				}
			);
		}, this.opts.pingMs);
	}

	private stopPing(): void {
		if (this.pingTimer) clearInterval(this.pingTimer);
		this.pingTimer = null;
	}

	private async refreshStatus(): Promise<void> {
		try {
			const a = await this.send({ t: 'get_status' });
			if (a.status) this.patch({ status: a.status });
		} catch (e) {
			this.setError(`get_status: ${(e as Error).message}`);
		}
	}

	private async refreshCatalog(): Promise<void> {
		if (this.catalogPending) {
			this.catalogAgain = true; // a change arrived mid-fetch: read once more
			return;
		}
		this.catalogPending = true;
		try {
			do {
				this.catalogAgain = false;
				const a = await this.send({ t: 'get_catalog' });
				if (a.items) this.patch({ catalog: a.items });
			} while (this.catalogAgain && this.s.connected);
		} finally {
			this.catalogPending = false;
		}
	}

	// ---------------------------------------------------------------- helpers

	private allocId(): number {
		// Positive, unique among unanswered commands; wrap well below 2^31.
		do {
			this.nextId = this.nextId >= 0x7fffffff ? 1 : this.nextId + 1;
		} while (this.pending.has(this.nextId));
		return this.nextId;
	}

	private failPending(code: string): void {
		for (const [id, p] of this.pending) {
			clearTimeout(p.timer);
			p.reject(new CommandError(code, p.t));
			this.pending.delete(id);
		}
	}

	private clearTimers(): void {
		this.stopPing();
		if (this.helloTimer) clearTimeout(this.helloTimer);
		this.helloTimer = null;
	}

	private setError(msg: string): void {
		this.patch({ lastError: msg });
	}

	private patch(p: Partial<ControllerState>): void {
		const keys = (Object.keys(p) as StateKey[]).filter((k) => this.s[k] !== p[k]);
		if (keys.length === 0) return;
		this.s = { ...this.s, ...p };
		this.emit('change', this.s, keys);
	}
}
