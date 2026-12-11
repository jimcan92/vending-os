// One long-lived server-side client to the vend-daemon WebSocket (127.0.0.1).
// The browser never talks to the daemon directly; /api/stream and the POST
// endpoints go through this bridge.
import { VEND_WS_PORT } from '$app/env/private';
import type { ControllerEvent, ControllerState, Snapshot } from '#lib/types.ts';

export type BridgeMessage =
	| { type: 'snapshot'; data: Snapshot }
	| { type: 'state'; data: Partial<ControllerState> }
	| { type: 'event'; data: ControllerEvent };

type Listener = (msg: BridgeMessage) => void;
type Reply = Record<string, unknown> & { t: string };
type Pending = { resolve: (r: Reply | null) => void; timer: ReturnType<typeof setTimeout> };

const MIN_BACKOFF = 500;
const MAX_BACKOFF = 10_000;
const REQUEST_TIMEOUT_MS = 10_000;

class DaemonClient {
	private ws: WebSocket | null = null;
	private connected = false;
	private simulator = false;
	private state: ControllerState | null = null;
	private listeners = new Set<Listener>();
	private pending = new Map<string, Pending>();
	private nextId = 1;
	private backoff = MIN_BACKOFF;
	private started = false;

	start(): void {
		if (this.started) return;
		this.started = true;
		this.connect();
	}

	get isConnected(): boolean {
		return this.connected;
	}

	get isSimulator(): boolean {
		return this.connected && this.simulator;
	}

	/** Door switch as reported by the controller (only the simulator sends `door` events today). Labels PIN sign-ins in the audit log. */
	get doorOpen(): boolean {
		return this.connected && this.state?.door?.open === true;
	}

	/** Credit > 0 or a vend running: staff mode must not be entered now. */
	get busy(): boolean {
		const st = this.state?.status;
		return !!st && (st.credit > 0 || st.state !== 'idle');
	}

	snapshot(): Snapshot {
		return { daemonConnected: this.connected, simulator: this.simulator, state: this.state };
	}

	subscribe(fn: Listener): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}

	/** Send a request and wait for the reply with the same id. Null on timeout/disconnect. */
	request(msg: Record<string, unknown>, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Reply | null> {
		const ws = this.ws;
		if (!ws || !this.connected || ws.readyState !== WebSocket.OPEN) return Promise.resolve(null);
		const id = `ui-${this.nextId++}`;
		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				resolve(null);
			}, timeoutMs);
			this.pending.set(id, { resolve, timer });
			ws.send(JSON.stringify({ ...msg, id }));
		});
	}

	private url(): string {
		return `ws://127.0.0.1:${VEND_WS_PORT}`;
	}

	private connect(): void {
		let ws: WebSocket;
		try {
			ws = new WebSocket(this.url());
		} catch (e) {
			console.error('[daemon] connect failed:', (e as Error).message);
			this.scheduleReconnect();
			return;
		}
		this.ws = ws;
		ws.addEventListener('message', (ev) => this.onMessage(ev.data));
		ws.addEventListener('close', () => this.onClose(ws));
		// An error is always followed by close; nothing else to do here.
		ws.addEventListener('error', () => {});
	}

	private scheduleReconnect(): void {
		const delay = this.backoff;
		this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF);
		setTimeout(() => this.connect(), delay);
	}

	private onClose(ws: WebSocket): void {
		if (this.ws !== ws) return;
		this.ws = null;
		const wasConnected = this.connected;
		this.connected = false;
		for (const [id, p] of this.pending) {
			clearTimeout(p.timer);
			p.resolve(null);
			this.pending.delete(id);
		}
		if (wasConnected) {
			console.warn('[daemon] disconnected');
			this.emit({ type: 'snapshot', data: this.snapshot() });
		}
		this.scheduleReconnect();
	}

	private onMessage(data: unknown): void {
		if (typeof data !== 'string') return;
		let msg: Reply;
		try {
			msg = JSON.parse(data);
		} catch {
			return;
		}
		if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
		switch (msg.t) {
			case 'snapshot':
				this.connected = true;
				this.backoff = MIN_BACKOFF;
				this.simulator = msg.simulator === true;
				this.state = (msg.state as ControllerState) ?? null;
				console.log(`[daemon] connected${this.simulator ? ' (simulator)' : ''}`);
				this.emit({ type: 'snapshot', data: this.snapshot() });
				return;
			case 'state': {
				const patch = (msg.patch ?? {}) as Partial<ControllerState>;
				if (this.state) this.state = { ...this.state, ...patch };
				this.emit({ type: 'state', data: patch });
				return;
			}
			case 'event':
				this.emit({ type: 'event', data: msg.event as ControllerEvent });
				return;
			default: {
				const id = typeof msg.id === 'string' ? msg.id : null;
				const p = id ? this.pending.get(id) : undefined;
				if (id && p) {
					clearTimeout(p.timer);
					this.pending.delete(id);
					p.resolve(msg);
				}
			}
		}
	}

	private emit(msg: BridgeMessage): void {
		for (const fn of this.listeners) {
			try {
				fn(msg);
			} catch (e) {
				console.error('[daemon] listener error:', (e as Error).message);
			}
		}
	}
}

// Keep a single instance across dev HMR reloads.
const g = globalThis as typeof globalThis & { __vendDaemon?: DaemonClient };

export function daemon(): DaemonClient {
	const d = (g.__vendDaemon ??= new DaemonClient());
	d.start();
	return d;
}
