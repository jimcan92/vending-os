import { Controller, type ControllerOptions } from '../src/controller.js';
import { Simulator, type SimulatorOptions } from '../src/simulator.js';
import { SimTransport } from '../src/transport.js';

export const FAST_SIM: SimulatorOptions = { vendMs: 40, faultHoldMs: 20, livenessMs: 5000 };

export async function waitFor(pred: () => boolean, timeoutMs = 2000, what = 'condition'): Promise<void> {
	const end = Date.now() + timeoutMs;
	while (!pred()) {
		if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
		await new Promise((r) => setTimeout(r, 5));
	}
}

export async function setup(simOpts: SimulatorOptions = {}, ctlOpts: ControllerOptions = {}) {
	const sim = new Simulator({ ...FAST_SIM, ...simOpts });
	const transport = new SimTransport(sim);
	const ctl = new Controller(transport, { ackTimeoutMs: 500, helloRetryMs: 100, ...ctlOpts });
	const logs: string[] = [];
	ctl.on('log', (l) => logs.push(l));
	ctl.start();
	await waitFor(() => ctl.state.connected && ctl.state.catalog.length === 60 && ctl.state.status !== null, 2000, 'attach + resync');
	return { sim, transport, ctl, logs, stop: () => ctl.stop() };
}
