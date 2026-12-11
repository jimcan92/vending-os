// Mirrors of the vend-daemon types (daemon/src/protocol.ts, daemon/src/controller.ts).
// Kept as a copy so the app does not type-check the daemon's Node sources.

export interface Machine {
	proto: number;
	fw: string;
	board: string;
	name: string;
	rows: number;
	cols: number;
	slots: number;
	max_stock: number;
	acceptor: 'pulse' | 'mdb';
}

export type VendState = 'idle' | 'starting' | 'vending' | 'fault';

export interface Status {
	credit: number;
	state: VendState;
	slot: number;
	accepting: boolean;
	host_required: boolean;
	test_mode: boolean;
	uptime: number;
}

export interface Item {
	slot: number;
	row: number;
	col: number;
	name: string;
	size: string;
	price: number;
	stock: number;
	available: boolean;
}

export interface ControllerState {
	linkOpen: boolean;
	connected: boolean;
	machine: Machine | null;
	status: Status | null;
	catalog: Item[];
	lastError: string | null;
	badFrames: number;
	/**
	 * Door switch from `door {open}` events (proposed HOST_PROTOCOL v1.1). Only the simulator
	 * sends them today (SIM panel → /api/sim/door); on real firmware this stays null (closed).
	 */
	door?: { open: boolean } | null;
}

export type ControllerEvent =
	| { t: 'boot'; seq: number; fw: string; reason: string }
	| { t: 'credit'; seq: number; credit: number }
	| { t: 'vend_started'; seq: number; slot: number; price: number }
	| { t: 'vend_start_failed'; seq: number; slot: number }
	| { t: 'vend_ok'; seq: number; slot: number; price: number; credit: number; stock: number }
	| { t: 'vend_failed'; seq: number; slot: number; reason: string; motor: string; credit: number }
	| { t: 'idle'; seq: number; after_fault: boolean }
	| { t: 'catalog_changed'; seq: number; slot: number };

/** Payload of the `snapshot` SSE message. */
export interface Snapshot {
	daemonConnected: boolean;
	simulator: boolean;
	state: ControllerState | null;
	/** Effective kiosk settings (added by /api/stream). */
	settings?: import('./settings').KioskSettings;
}

export interface VendResult {
	ok: boolean;
	err?: string;
}

export const SIM_BILLS = [20, 50, 100, 200, 500, 1000] as const;
