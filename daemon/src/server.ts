// WebSocket API for the kiosk UI, bound to localhost.
//
// daemon → UI:
//   {t:"snapshot", state}                 on connect
//   {t:"state", patch}                    changed top-level keys of the state mirror
//   {t:"event", event}                    controller event (credit, vend_ok, vend_failed, …)
//   {t:"vend_result", id?, slot, ok, err?}
//   {t:"sim_bill_result", id?, ok, amount, err?}
//   {t:"sim_door_result", id?, ok, open}
//   {t:"sales_result", id?, from, to, totals:{cash_in, sales, vends, failed}, items:[{slot, name, qty, total}], recent:[…]}
//   {t:"logs_result", id?, lines:[{ts, text}]}
//   {t:"error", id?, err}                 bad_message | unknown_type | not_simulator | no_store
// UI → daemon:
//   {t:"vend", slot, id?}
//   {t:"sim_bill", amount, id?}           simulator only
//   {t:"sim_door", open, id?}             simulator only: flip the simulated door switch
//   {t:"sales", from, to, id?}            from/to: epoch ms or ISO date string, from <= to
//   {t:"logs", limit?, id?}               limit 1…500, default 100
import { WebSocketServer, WebSocket } from 'ws';
import { isObject } from './protocol.js';
import type { Controller, ControllerState, StateKey } from './controller.js';
import type { Simulator } from './simulator.js';
import type { Store } from './store.js';

export const SIM_BILLS = [20, 50, 100, 200, 500, 1000] as const;

export interface ServerOptions {
	host?: string;
	port: number;
	controller: Controller;
	/** Set only when running against the simulator: enables `sim_bill`. */
	simulator?: Simulator | null;
	/** If non-empty, only these Origin headers may connect. */
	allowedOrigins?: string[];
	/** SQLite log; enables `sales` and `logs`. */
	store?: Store | null;
}

/** Epoch ms from an integer or an ISO date string; null if invalid. */
export function parseTime(v: unknown): number | null {
	if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? v : null;
	if (typeof v === 'string' && v.length <= 40 && /^\d{4}-\d{2}-\d{2}/.test(v)) {
		const t = Date.parse(v);
		return Number.isFinite(t) && t >= 0 ? t : null;
	}
	return null;
}

type ReqId = string | number | undefined;

export class UiServer {
	private wss: WebSocketServer | null = null;
	private readonly c: Controller;

	constructor(private readonly opts: ServerOptions) {
		this.c = opts.controller;
	}

	/** Resolves with the bound port once listening. */
	start(): Promise<number> {
		const origins = this.opts.allowedOrigins ?? [];
		const wss = new WebSocketServer({
			host: this.opts.host ?? '127.0.0.1',
			port: this.opts.port,
			maxPayload: 4096,
			verifyClient: origins.length ? (info: { origin: string }) => origins.includes(info.origin) : undefined
		});
		this.wss = wss;
		wss.on('connection', (ws) => this.onConnection(ws));
		this.c.on('change', this.onChange);
		this.c.on('event', this.onEvent);
		return new Promise((resolve, reject) => {
			wss.once('listening', () => {
				const addr = wss.address();
				resolve(typeof addr === 'object' && addr ? addr.port : this.opts.port);
			});
			wss.once('error', reject);
			wss.on('error', (e) => console.error('[ws]', e.message));
		});
	}

	async stop(): Promise<void> {
		this.c.off('change', this.onChange);
		this.c.off('event', this.onEvent);
		const wss = this.wss;
		this.wss = null;
		if (!wss) return;
		for (const ws of wss.clients) ws.terminate();
		await new Promise<void>((resolve) => wss.close(() => resolve()));
	}

	private onChange = (state: ControllerState, keys: StateKey[]): void => {
		const patch: Partial<Record<StateKey, unknown>> = {};
		for (const k of keys) patch[k] = state[k];
		this.broadcast({ t: 'state', patch });
	};

	private onEvent = (event: unknown): void => {
		this.broadcast({ t: 'event', event });
	};

	private broadcast(msg: unknown): void {
		if (!this.wss) return;
		const data = JSON.stringify(msg);
		for (const ws of this.wss.clients) if (ws.readyState === WebSocket.OPEN) ws.send(data);
	}

	private onConnection(ws: WebSocket): void {
		send(ws, { t: 'snapshot', state: this.c.state, simulator: !!this.opts.simulator });
		ws.on('message', (data, isBinary) => {
			if (isBinary) return send(ws, { t: 'error', err: 'bad_message' });
			void this.onMessage(ws, data.toString());
		});
		ws.on('error', () => ws.terminate());
	}

	private async onMessage(ws: WebSocket, text: string): Promise<void> {
		let msg: unknown;
		try {
			msg = JSON.parse(text);
		} catch {
			return send(ws, { t: 'error', err: 'bad_message' });
		}
		if (!isObject(msg) || typeof msg.t !== 'string') return send(ws, { t: 'error', err: 'bad_message' });
		const id = msg.id;
		if (id !== undefined && !(typeof id === 'string' && id.length <= 64) && !Number.isInteger(id)) {
			return send(ws, { t: 'error', err: 'bad_message' });
		}
		const reqId = id as ReqId;
		switch (msg.t) {
			case 'vend': {
				const slot = msg.slot;
				if (!Number.isInteger(slot) || (slot as number) < 1 || (slot as number) > 999) {
					return send(ws, { t: 'error', id: reqId, err: 'bad_message' });
				}
				const r = await this.c.vend(slot as number);
				return send(ws, { t: 'vend_result', id: reqId, slot, ...r });
			}
			case 'sim_bill': {
				const sim = this.opts.simulator;
				if (!sim) return send(ws, { t: 'error', id: reqId, err: 'not_simulator' });
				const amount = msg.amount;
				if (!SIM_BILLS.includes(amount as (typeof SIM_BILLS)[number])) {
					return send(ws, { t: 'error', id: reqId, err: 'bad_message' });
				}
				const ok = sim.insertBill(amount as number);
				return send(ws, { t: 'sim_bill_result', id: reqId, amount, ok, ...(ok ? {} : { err: 'not_accepting' }) });
			}
			case 'sim_door': {
				const sim = this.opts.simulator;
				if (!sim) return send(ws, { t: 'error', id: reqId, err: 'not_simulator' });
				if (typeof msg.open !== 'boolean') return send(ws, { t: 'error', id: reqId, err: 'bad_message' });
				sim.setDoor(msg.open);
				return send(ws, { t: 'sim_door_result', id: reqId, ok: true, open: msg.open });
			}
			case 'sales': {
				const store = this.opts.store;
				if (!store) return send(ws, { t: 'error', id: reqId, err: 'no_store' });
				const from = parseTime(msg.from);
				const to = parseTime(msg.to);
				if (from === null || to === null || from > to) return send(ws, { t: 'error', id: reqId, err: 'bad_message' });
				const r = store.sales(from, to);
				const names = new Map(this.c.state.catalog.map((i) => [i.slot, i.name]));
				return send(ws, {
					t: 'sales_result',
					id: reqId,
					from,
					to,
					totals: r.totals,
					items: r.items.map((i) => ({ ...i, name: names.get(i.slot) ?? null })),
					recent: r.recent.map((x) => ({ ...x, name: x.slot === null ? null : (names.get(x.slot) ?? null) }))
				});
			}
			case 'logs': {
				const store = this.opts.store;
				if (!store) return send(ws, { t: 'error', id: reqId, err: 'no_store' });
				const limit = msg.limit === undefined ? 100 : msg.limit;
				if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > 500) {
					return send(ws, { t: 'error', id: reqId, err: 'bad_message' });
				}
				return send(ws, { t: 'logs_result', id: reqId, lines: store.recentLogs(limit as number) });
			}
			default:
				return send(ws, { t: 'error', id: reqId, err: 'unknown_type' });
		}
	}
}

function send(ws: WebSocket, msg: unknown): void {
	if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
