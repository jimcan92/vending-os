// vend-daemon entry: VMCU_PORT=/dev/vmcu (default) or VMCU_PORT=sim.
import { Controller } from './controller.js';
import { UiServer } from './server.js';
import { Simulator } from './simulator.js';
import { Store, recordController } from './store.js';
import { SerialTransport, SimTransport, type LineTransport } from './transport.js';

function envInt(name: string, def: number): number {
	const v = process.env[name];
	if (v === undefined || v === '') return def;
	const n = Number(v);
	if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer, got "${v}"`);
	return n;
}

async function main(): Promise<void> {
	const portPath = process.env.VMCU_PORT || '/dev/vmcu';
	const dbPath = process.env.VEND_DB || './data/vend.db';
	const wsPort = envInt('VEND_WS_PORT', 8765);
	const origins = (process.env.VEND_WS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

	let sim: Simulator | null = null;
	let transport: LineTransport;
	if (portPath === 'sim') {
		sim = new Simulator({
			failSlot: envInt('SIM_FAIL_SLOT', 23),
			hostRequired: process.env.SIM_HOST_REQUIRED === '1',
			chatterMs: 10_000
		});
		transport = new SimTransport(sim);
	} else {
		transport = new SerialTransport({ path: portPath });
	}

	const store = new Store(dbPath);
	const controller = new Controller(transport);
	recordController(store, controller);
	controller.on('change', (s, keys) => {
		if (keys.includes('connected')) console.log(`[vmcu] ${s.connected ? 'attached' : 'detached'}`);
		if (keys.includes('lastError') && s.lastError) console.warn(`[vmcu] ${s.lastError}`);
	});
	controller.on('bad', (reason) => console.warn(`[vmcu] bad frame: ${reason}`));

	const server = new UiServer({ port: wsPort, controller, simulator: sim, allowedOrigins: origins, store });
	const bound = await server.start();
	controller.start();
	console.log(`[vend-daemon] ${transport.description}, db ${dbPath}, ws://127.0.0.1:${bound}`);

	let stopping = false;
	const shutdown = async (sig: string) => {
		if (stopping) return;
		stopping = true;
		console.log(`[vend-daemon] ${sig}, shutting down`);
		const force = setTimeout(() => process.exit(1), 5000);
		force.unref();
		try {
			await server.stop();
			await controller.stop();
		} finally {
			store.close();
		}
		process.exit(0);
	};
	process.on('SIGTERM', () => void shutdown('SIGTERM'));
	process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((e) => {
	console.error('[vend-daemon] fatal:', e instanceof Error ? e.message : e);
	process.exit(1);
});
