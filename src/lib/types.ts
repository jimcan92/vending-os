// Mirrors of the vend-daemon types (daemon/src/protocol.ts, controller.ts, simulator.ts), host
// protocol v2. Kept as a copy so the app does not type-check the daemon's Node sources.
// The controller knows nothing about products: the kiosk owns them (kiosk.db `products`).

export interface Machine {
	proto: number;
	fw: string;
	board: string;
	name: string;
	rows: number;
	cols: number;
	slots: number;
	acceptor: string;
	door_sensor?: boolean;
}

export type VendState = 'idle' | 'starting' | 'vending' | 'testing' | 'fault';

export interface LastVend {
	slot: number;
	price: number;
	result: 'ok' | 'failed' | 'start_failed' | 'test_ok' | 'test_failed' | string;
	seq: number;
}

export interface Status {
	credit: number;
	state: VendState | string;
	slot: number;
	accepting: boolean;
	door_open: boolean;
	uptime: number;
	wifi?: { connected: boolean; ip?: string | null };
	last_vend?: LastVend | null;
}

export interface ControllerState {
	linkOpen: boolean;
	connected: boolean;
	machine: Machine | null;
	status: Status | null;
	lastError: string | null;
	badFrames: number;
}

export type ControllerEvent =
	| { t: 'boot'; seq: number; fw: string; reason: string; credit: number }
	| { t: 'bill'; seq: number; amount: number }
	| { t: 'credit'; seq: number; credit: number; source: string }
	| { t: 'accepting'; seq: number; accepting: boolean }
	| { t: 'door'; seq: number; open: boolean }
	| { t: 'vend_started'; seq: number; slot: number; price: number }
	| { t: 'vend_start_failed'; seq: number; slot: number; reason: string }
	| { t: 'vend_ok'; seq: number; slot: number; price: number; credit: number }
	| { t: 'vend_failed'; seq: number; slot: number; reason: string; motor: string; credit: number }
	| { t: 'test_done'; seq: number; slot: number; ok: boolean; motor: string }
	| { t: 'idle'; seq: number; after_fault: boolean };

/** `vend_recovered` from the daemon: a vend result learned from `status.last_vend`. */
export interface VendRecovered {
	slot: number;
	price: number | null;
	result: 'ok' | 'failed';
	reason: string | null;
	credit: number | null;
	recovered: true;
}

export type LedMode = 'off' | 'on' | 'blink' | 'pulse';
export interface LedState {
	mode: LedMode;
	color: string;
	period_ms: number;
}

/** Simulator outputs (daemon `sim` message), for the SIM panel. */
export interface SimState {
	powered: boolean;
	attached: boolean;
	credit: number;
	nvs_credit: number;
	accepting: boolean;
	accept_wish: boolean;
	door_open: boolean;
	state: string;
	slot: number;
	offline: boolean;
	leds: { status: LedState; rgb: LedState };
	buzz: { pattern: string | null; tones: [number, number][]; until: number } | null;
}

/** One slot of the shop: a kiosk product joined with the machine layout. */
export interface Item {
	slot: number;
	row: number;
	col: number;
	name: string;
	size: string;
	price: number;
	stock: number;
	maxStock: number;
	/** Enabled by the owner. Sold out is `stock <= 0`. */
	available: boolean;
	/** Uploaded photo URL (cache-busted), or null: the sample picture / initials are used. */
	image: string | null;
}

/** Payload of the `snapshot` SSE message. */
export interface Snapshot {
	daemonConnected: boolean;
	simulator: boolean;
	state: ControllerState | null;
	/** Simulator outputs, or null. */
	sim?: SimState | null;
	/** The shop catalog (added by /api/stream). */
	products?: Item[];
	/** Effective kiosk settings (added by /api/stream). */
	settings?: import('./settings').KioskSettings;
}

export interface VendResult {
	ok: boolean;
	err?: string;
}

export const SIM_BILLS = [20, 50, 100, 200, 500, 1000] as const;

export interface LedCommand {
	target: 'status' | 'rgb';
	mode: LedMode;
	color?: string;
	period_ms?: number;
}

/** GET /api/staff/machine. */
export interface MachineInfo extends Snapshot {
	ok: boolean;
	outputs: {
		accept: boolean | null;
		cue: string;
		leds: { status: LedCommand | null; rgb: LedCommand | null };
		lastBuzz: { pattern: string; ts: number } | null;
		screens: number;
		staffActive: boolean;
	};
	canClearCredit: boolean;
	logs: { ts: number; text: string }[] | null;
}
