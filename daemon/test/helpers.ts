import { WebSocket } from 'ws';
import { Controller, type ControllerOptions } from '../src/controller.js';
import { encodeFrame, parseLine, type RawFrame } from '../src/protocol.js';
import { Simulator, type SimulatorOptions } from '../src/simulator.js';
import { SimTransport } from '../src/transport.js';
import type { UiServer } from '../src/server.js';

type Msg = Record<string, any>;

export const FAST_SIM: SimulatorOptions = { vendMs: 40, faultHoldMs: 20, livenessMs: 5000 };

export async function waitFor(pred: () => boolean, timeoutMs = 2000, what = 'condition'): Promise<void> {
	const end = Date.now() + timeoutMs;
	while (!pred()) {
		if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
		await new Promise((r) => setTimeout(r, 5));
	}
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Simulator + controller, attached and resynced. `accept: true` also turns the acceptor on. */
export async function setup(simOpts: SimulatorOptions = {}, ctlOpts: ControllerOptions & { accept?: boolean } = {}) {
	const { accept, ...copts } = ctlOpts;
	const sim = new Simulator({ ...FAST_SIM, ...simOpts });
	const transport = new SimTransport(sim);
	const ctl = new Controller(transport, { ackTimeoutMs: 500, helloRetryMs: 100, ...copts });
	const logs: string[] = [];
	ctl.on('log', (l) => logs.push(l));
	ctl.start();
	await waitFor(() => ctl.state.connected && ctl.state.status !== null, 2000, 'attach + resync');
	if (accept) {
		const r = await ctl.accept(true);
		if (!r.ok || !r.accepting) throw new Error(`accept failed: ${JSON.stringify(r)}`);
	}
	return { sim, transport, ctl, logs, stop: () => ctl.stop() };
}

/** A raw host link to a simulator (no Controller), for wire-level checks. */
export function rawLink(simOpts: SimulatorOptions = {}) {
	const sim = new Simulator({ ...FAST_SIM, ...simOpts });
	const t = new SimTransport(sim);
	const lines: string[] = [];
	t.on('line', (l) => lines.push(l));
	t.start();
	let nextId = 100;
	const frames = (): RawFrame[] =>
		lines.flatMap((l) => {
			const p = parseLine(l);
			return p.kind === 'frame' ? [p.msg] : [];
		});
	/** Send a command; resolves with its ack. */
	const cmd = async (body: Record<string, unknown> & { t: string }, id = nextId++): Promise<RawFrame> => {
		t.writeLine(encodeFrame({ ...body, id }));
		let ack: RawFrame | undefined;
		await waitFor(() => !!(ack = frames().find((f) => f.t === 'ack' && f.id === id)), 1000, `ack ${body.t}`);
		return ack!;
	};
	return { sim, t, lines, frames, cmd, stop: () => t.stop() };
}

/** Connect a WebSocket client to a UiServer (started here unless `port` is given). */
export async function connect(server: UiServer, port?: number) {
	const p = port ?? (await server.start());
	const ws = new WebSocket(`ws://127.0.0.1:${p}`);
	const msgs: Msg[] = [];
	ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
	await new Promise((r, j) => (ws.once('open', r), ws.once('error', j)));
	const reply = (pred: (m: Msg) => boolean, ms = 1500) => waitFor(() => msgs.some(pred), ms).then(() => msgs.find(pred)!);
	let n = 0;
	/** Send a request with a fresh id and wait for the answer with that id. */
	const req = async (body: Msg) => {
		const id = `r${n++}`;
		ws.send(JSON.stringify({ ...body, id }));
		return reply((m) => m.id === id);
	};
	return { ws, msgs, reply, req, port: p };
}

