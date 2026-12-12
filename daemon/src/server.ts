// WebSocket API for the kiosk server, bound to localhost. The full contract is in README.md.
//
// daemon → UI:
//   {t:"snapshot", state, simulator, sim}   on connect (sim: simulator outputs or null)
//   {t:"state", patch}                      changed top-level keys of the state mirror
//   {t:"event", event}                      controller event (bill, credit, accepting, door, vend_ok, …)
//   {t:"vend_recovered", outcome}           a vend result learned from status.last_vend
//   {t:"sim", sim}                          simulator outputs changed (LEDs, buzzer, door, credit)
//   {t:"<request>_result", id?, ok, …}      one answer per request
//   {t:"error", id?, err}                   bad_message | unknown_type | not_simulator | no_store
// UI → daemon (optional id echoed back):
//   vend {slot, price} · test_motor {slot} · accept {on} · led {target, mode, color?, period_ms?}
//   buzz {pattern} | {tones} · clear_credit {reason} · sales {from, to} · logs {limit?}
//   sample_products · sim_bill {amount} · sim_door {open} · sim_reboot · sim_fail {slot}
import { WebSocketServer, WebSocket } from 'ws';
import { MAX_PRICE, isObject, validReason, validateBuzz, validateLed } from './protocol.js';
import { sampleSlots } from './sample-products.js';
import type { Controller, ControllerState, StateKey, VendOutcome } from './controller.js';
import type { SimState, Simulator } from './simulator.js';
import type { Store } from './store.js';

export const SIM_BILLS = [20, 50, 100, 200, 500, 1000] as const;

export interface ServerOptions {
	host?: string;
	port: number;
	controller: Controller;
	/** Set only when running against the simulator: enables `sim_*` requests and `sim` messages. */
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
		this.c.on('vend_done', this.onVendDone);
		this.opts.simulator?.on('change', this.onSim);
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
		this.c.off('vend_done', this.onVendDone);
		this.opts.simulator?.off('change', this.onSim);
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

	private onVendDone = (outcome: VendOutcome): void => {
		if (outcome.recovered) this.broadcast({ t: 'vend_recovered', outcome });
	};

	private onSim = (sim: SimState): void => {
		this.broadcast({ t: 'sim', sim });
	};

	private broadcast(msg: unknown): void {
		if (!this.wss) return;
		const data = JSON.stringify(msg);
		for (const ws of this.wss.clients) if (ws.readyState === WebSocket.OPEN) ws.send(data);
	}

	private onConnection(ws: WebSocket): void {
		const sim = this.opts.simulator;
		send(ws, { t: 'snapshot', state: this.c.state, simulator: !!sim, sim: sim ? sim.simState : null });
		ws.on('message', (data, isBinary) => {
			if (isBinary) return send(ws, { t: 'error', err: 'bad_message' });
			void this.onMessage(ws, data.toString());
		});
		ws.on('error', () => ws.terminate());
		ws.on('close', () => {
			// No screen left: nobody can see the credit, so stop taking bills.
			if (this.wss && this.wss.clients.size === 0) void this.c.accept(false);
		});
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
				const { slot, price } = msg;
				if (!isSlot(slot) || !Number.isInteger(price) || (price as number) < 1 || (price as number) > MAX_PRICE) {
					return send(ws, { t: 'error', id: reqId, err: 'bad_message' });
				}
				const r = await this.c.vend(slot, price as number);
				return send(ws, { t: 'vend_result', id: reqId, slot, price, ...r });
			}
			case 'test_motor': {
				const slot = msg.slot;
				if (!isSlot(slot)) return send(ws, { t: 'error', id: reqId, err: 'bad_message' });
				const r = await this.c.testMotor(slot);
				return send(ws, { t: 'test_motor_result', id: reqId, slot, ...r });
			}
			case 'accept': {
				if (typeof msg.on !== 'boolean') return send(ws, { t: 'error', id: reqId, err: 'bad_message' });
				const r = await this.c.accept(msg.on);
				return send(ws, { t: 'accept_result', id: reqId, on: msg.on, ...r });
			}
			case 'led': {
				const spec = validateLed(msg);
				if (!spec) return send(ws, { t: 'error', id: reqId, err: 'bad_message' });
				const r = await this.c.led(spec);
				return send(ws, { t: 'led_result', id: reqId, ...r });
			}
			case 'buzz': {
				const spec = validateBuzz(msg);
				if (!spec) return send(ws, { t: 'error', id: reqId, err: 'bad_message' });
				const r = await this.c.buzz(spec);
				return send(ws, { t: 'buzz_result', id: reqId, ...r });
			}
			case 'clear_credit': {
				const reason = msg.reason;
				if (!validReason(reason) || reason.trim() === '') return send(ws, { t: 'error', id: reqId, err: 'bad_message' });
				const r = await this.c.clearCredit(reason);
				return send(ws, { t: 'clear_credit_result', id: reqId, ...r });
			}
			case 'sample_products':
				return send(ws, { t: 'sample_products_result', id: reqId, items: sampleSlots() });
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
			case 'sim_reboot': {
				const sim = this.opts.simulator;
				if (!sim) return send(ws, { t: 'error', id: reqId, err: 'not_simulator' });
				sim.reboot();
				return send(ws, { t: 'sim_reboot_result', id: reqId, ok: true });
			}
			case 'sim_fail': {
				const sim = this.opts.simulator;
				if (!sim) return send(ws, { t: 'error', id: reqId, err: 'not_simulator' });
				const slot = msg.slot;
				if (!Number.isInteger(slot) || (slot as number) < 0 || (slot as number) > 999) {
					return send(ws, { t: 'error', id: reqId, err: 'bad_message' });
				}
				sim.setFailSlot(slot as number);
				return send(ws, { t: 'sim_fail_result', id: reqId, ok: true, slot });
			}
			case 'sales': {
				const store = this.opts.store;
				if (!store) return send(ws, { t: 'error', id: reqId, err: 'no_store' });
				const from = parseTime(msg.from);
				const to = parseTime(msg.to);
				if (from === null || to === null || from > to) return send(ws, { t: 'error', id: reqId, err: 'bad_message' });
				const r = store.sales(from, to);
				return send(ws, { t: 'sales_result', id: reqId, from, to, ...r });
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

function isSlot(v: unknown): v is number {
	return Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 999;
}

function send(ws: WebSocket, msg: unknown): void {
	if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
