// Client for the vmcu controller (host protocol v2): attach, liveness, ack matching,
// resync, state mirror, commands. The controller is an I/O controller; products live in the kiosk.
import { EventEmitter } from 'node:events';
import {
	PROTO_VERSION,
	encodeFrame,
	parseLine,
	validateControllerFrame,
	type Ack,
	type AckOk,
	type BuzzSpec,
	type CommandBody,
	type ControllerEvent,
	type HostCommand,
	type LastVend,
	type LedSpec,
	type LedTarget,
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
	/** Mirror of the controller `status` (get_status + events). null until first read. */
	status: Status | null;
	lastError: string | null;
	/** Bad frames received (CRC/JSON/field errors). */
	badFrames: number;
}

export type StateKey = keyof ControllerState;

/** The outcome of a host `vend`, for the sales log. */
export interface VendOutcome {
	slot: number;
	price: number | null;
	result: 'ok' | 'failed';
	reason: string | null;
	credit: number | null;
	/** Learned from `status.last_vend` after a detach or lost frames, not from the live event. */
	recovered: boolean;
}

export type ControllerEvents = {
	/** State mirror changed; `keys` lists the top-level keys that changed. */
	change: [state: ControllerState, keys: StateKey[]];
	/** A validated controller event frame (credit, vend_ok, …). */
	event: [ev: ControllerEvent];
	/** Every frame on the wire, both directions (for the store). */
	frame: [dir: 'rx' | 'tx', msg: Record<string, unknown>, raw: string];
	log: [text: string];
	/** A host-requested vend was refused or could not be sent. */
	vend_refused: [slot: number, price: number, err: string];
	/** A vend ended (ok or motor fault), live or recovered from `last_vend`. */
	vend_done: [outcome: VendOutcome];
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

export type CmdResult<T extends object = object> = ({ ok: true } & T) | { ok: false; err: string };

type Pending = { t: string; resolve: (a: AckOk) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };
type Inflight = { kind: 'vend' | 'test'; slot: number; price: number; ackSeq: number };

export class Controller extends EventEmitter<ControllerEvents> {
	readonly opts: Required<ControllerOptions>;
	private s: ControllerState = {
		linkOpen: false,
		connected: false,
		machine: null,
		status: null,
		lastError: null,
		badFrames: 0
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
	private running = false;
	/** The vend/test we started and whose result we have not seen yet. */
	private inflight: Inflight | null = null;
	/** What the host last asked for; re-applied after every (re-)attach. */
	private wish: { accept: boolean; led: Partial<Record<LedTarget, LedSpec>> } = { accept: false, led: {} };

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

	// ---------------------------------------------------------------- commands

	/** Ask the controller to take `price` from the credit and run `slot`. Never rejects. */
	async vend(slot: number, price: number): Promise<CmdResult<{ slot: number; price: number }>> {
		const r = await this.request({ t: 'vend', slot, price });
		if (!r.ok) {
			this.emit('vend_refused', slot, price, r.err);
			return r;
		}
		return { ok: true, slot, price };
	}

	/** Run one slot's motor with no credit involved (staff; allowed with the door open). */
	async testMotor(slot: number): Promise<CmdResult<{ slot: number }>> {
		const r = await this.request({ t: 'test_motor', slot });
		return r.ok ? { ok: true, slot } : r;
	}

	/** Turn bill acceptance on/off. The wish is remembered and re-sent after a re-attach. */
	async accept(on: boolean): Promise<CmdResult<{ accepting: boolean }>> {
		this.wish.accept = on;
		const r = await this.request({ t: 'accept', on });
		if (!r.ok) return r;
		const accepting = r.ack.accepting ?? false;
		this.patchStatus({ accepting });
		return { ok: true, accepting };
	}

	/** Set an LED pattern. Remembered per target and re-sent after a re-attach. */
	async led(spec: LedSpec): Promise<CmdResult> {
		this.wish.led[spec.target] = spec;
		const r = await this.request({ t: 'led', ...spec });
		return r.ok ? { ok: true } : r;
	}

	async buzz(spec: BuzzSpec): Promise<CmdResult> {
		const r = await this.request({ t: 'buzz', ...spec } as CommandBody);
		return r.ok ? { ok: true } : r;
	}

	/** Set credit to 0 (staff refunded by hand). `reason` ≤ 40 bytes; the kiosk logs who did it. */
	async clearCredit(reason: string): Promise<CmdResult<{ cleared: number }>> {
		const r = await this.request({ t: 'clear_credit', reason });
		return r.ok ? { ok: true, cleared: r.ack.cleared ?? 0 } : r;
	}

	private async request(body: CommandBody): Promise<{ ok: true; ack: AckOk } | { ok: false; err: string }> {
		if (!this.s.connected) return { ok: false, err: 'not_connected' };
		try {
			return { ok: true, ack: await this.send(body) };
		} catch (e) {
			return { ok: false, err: e instanceof CommandError ? e.code : String(e) };
		}
	}

	/** Re-read status (and recover a vend result we missed). Coalesces overlapping calls. */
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
				if (st.status) {
					this.patch({ status: st.status });
					this.recoverInflight(st.status);
				}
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
		if (a.ok) {
			// Track the run synchronously: its events may be in the same serial chunk as the ack.
			if ((p.t === 'vend' || p.t === 'test_motor') && Number.isInteger(a.slot)) {
				const kind = p.t === 'vend' ? 'vend' : 'test';
				this.inflight = { kind, slot: a.slot!, price: a.price ?? 0, ackSeq: a.seq };
				this.patchStatus({ state: kind === 'vend' ? 'starting' : 'testing', slot: a.slot! });
			}
			p.resolve(a);
		} else {
			if (a.err === 'not_attached') this.onDetached('controller says not attached');
			p.reject(new CommandError(a.err, p.t));
		}
	}

	private onEvent(ev: ControllerEvent): void {
		switch (ev.t) {
			case 'credit':
				this.patchStatus({ credit: ev.credit });
				break;
			case 'accepting':
				this.patchStatus({ accepting: ev.accepting });
				break;
			case 'door':
				this.patchStatus({ door_open: ev.open });
				break;
			case 'vend_started':
				this.patchStatus({ state: 'vending', slot: ev.slot });
				break;
			case 'vend_start_failed':
				this.clearInflight('vend', ev.slot);
				this.setError(`vend start failed on slot ${ev.slot}: ${ev.reason}`);
				break;
			case 'vend_ok':
				this.patchStatus({ credit: ev.credit });
				this.clearInflight('vend', ev.slot);
				this.emit('vend_done', {
					slot: ev.slot,
					price: ev.price,
					result: 'ok',
					reason: null,
					credit: ev.credit,
					recovered: false
				});
				break;
			case 'vend_failed': {
				const price = this.inflight?.kind === 'vend' && this.inflight.slot === ev.slot ? this.inflight.price : null;
				this.patchStatus({ state: 'fault', credit: ev.credit });
				this.clearInflight('vend', ev.slot);
				this.setError(`vend failed on slot ${ev.slot}: ${ev.reason} (${ev.motor})`);
				this.emit('vend_done', {
					slot: ev.slot,
					price,
					result: 'failed',
					reason: `${ev.motor}: ${ev.reason}`,
					credit: ev.credit,
					recovered: false
				});
				break;
			}
			case 'test_done':
				if (!ev.ok) this.patchStatus({ state: 'fault' });
				this.clearInflight('test', ev.slot);
				break;
			case 'idle':
				this.patchStatus({ state: 'idle', slot: 0 });
				void this.refreshStatus(); // exact accepting + last_vend
				break;
			case 'bill':
			case 'boot':
				break; // bill: credit event follows; boot: handled as a reboot by onLine
		}
		this.emit('event', ev);
	}

	private clearInflight(kind: Inflight['kind'], slot: number): void {
		if (this.inflight?.kind === kind && this.inflight.slot === slot) this.inflight = null;
	}

	/**
	 * After a detach, lost frames or a reboot, `status.last_vend` tells how our vend ended.
	 * A result with seq >= the vend ack's seq for the same slot is ours.
	 */
	private recoverInflight(st: Status): void {
		const f = this.inflight;
		if (!f) return;
		if (st.state !== 'idle' && st.state !== 'fault') return; // still running: live events will come
		const lv: LastVend | null | undefined = st.last_vend;
		if (!lv || lv.slot !== f.slot || lv.seq < f.ackSeq) {
			this.inflight = null;
			this.setError(`${f.kind} on slot ${f.slot}: outcome unknown (controller lost it)`);
			return;
		}
		this.inflight = null;
		if (f.kind !== 'vend') return;
		if (lv.result === 'ok' || lv.result === 'failed') {
			this.emit('vend_done', {
				slot: f.slot,
				price: lv.price || f.price,
				result: lv.result,
				reason: lv.result === 'failed' ? 'recovered: failed' : null,
				credit: st.credit,
				recovered: true
			});
		}
	}

	private onReboot(why: string): void {
		this.setError(why);
		this.onDetached(why);
	}

	/** We lost attachment: stop pinging, fail commands, say hello again. */
	private onDetached(why: string): void {
		if (this.s.connected) this.patch({ connected: false, lastError: why });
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
			.then(async (ack) => {
				this.helloInFlight = false;
				if (!ack.machine) throw new CommandError('hello ack without machine', 'hello');
				this.missedPings = 0;
				this.patch({ connected: true, machine: ack.machine, lastError: null });
				this.startPing();
				await this.resync();
				await this.reapplyWishes();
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

	/** Acceptance starts off after every hello and the offline light shows: restore the host's wishes. */
	private async reapplyWishes(): Promise<void> {
		for (const spec of Object.values(this.wish.led)) {
			if (spec && this.s.connected) await this.request({ t: 'led', ...spec });
		}
		if (this.wish.accept && this.s.connected) {
			const r = await this.request({ t: 'accept', on: true });
			if (r.ok && r.ack.accepting !== undefined) this.patchStatus({ accepting: r.ack.accepting });
		}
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

	private patchStatus(p: Partial<Status>): void {
		if (this.s.status) this.patch({ status: { ...this.s.status, ...p } });
	}

	private patch(p: Partial<ControllerState>): void {
		const keys = (Object.keys(p) as StateKey[]).filter((k) => this.s[k] !== p[k]);
		if (keys.length === 0) return;
		this.s = { ...this.s, ...p };
		this.emit('change', this.s, keys);
	}
}
