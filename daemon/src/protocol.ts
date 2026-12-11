// VMCU host protocol v1 — see vmcu/docs/HOST_PROTOCOL.md (the contract).
// Frame: ~<json>*<CRC-16/CCITT-FALSE as 4 hex>\n

export const PROTO_VERSION = 1;
/** Spec limit for the JSON part of a frame. Enforced on what we send. */
export const MAX_JSON_BYTES = 1024;
/**
 * Limit we accept on receive. The spec says 1024, but a 60-slot `get_catalog`
 * ack cannot fit in 1024 bytes, so we are lenient on input (see README).
 */
export const MAX_RX_JSON_BYTES = 64 * 1024;

// ---------- objects ----------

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

// ---------- host -> controller ----------

export type HelloCmd = { t: 'hello'; id: number; proto: number };
export type PingCmd = { t: 'ping'; id: number };
export type GetStatusCmd = { t: 'get_status'; id: number };
export type GetCatalogCmd = { t: 'get_catalog'; id: number };
export type VendCmd = { t: 'vend'; id: number; slot: number };
export type HostCommand = HelloCmd | PingCmd | GetStatusCmd | GetCatalogCmd | VendCmd;
export type CommandType = HostCommand['t'];
/** A command without its id; the controller client assigns ids. */
export type CommandBody = HostCommand extends infer C ? (C extends HostCommand ? Omit<C, 'id'> : never) : never;

export const VEND_REFUSALS = [
	'invalid_slot',
	'invalid_price',
	'no_credit',
	'busy',
	'unavailable',
	'sold_out',
	'start_failed'
] as const;
export type VendRefusal = (typeof VEND_REFUSALS)[number];
export type AckError = 'bad_command' | 'proto' | 'not_attached' | VendRefusal;

// ---------- controller -> host ----------

export type AckOk = { t: 'ack'; seq: number; id: number; ok: true } & {
	machine?: Machine;
	status?: Status;
	items?: Item[];
	slot?: number;
};
export type AckErr = { t: 'ack'; seq: number; id: number; ok: false; err: AckError | string };
export type Ack = AckOk | AckErr;

export type BootEvent = { t: 'boot'; seq: number; fw: string; reason: string };
export type CreditEvent = { t: 'credit'; seq: number; credit: number };
export type VendStartedEvent = { t: 'vend_started'; seq: number; slot: number; price: number };
export type VendStartFailedEvent = { t: 'vend_start_failed'; seq: number; slot: number };
export type VendOkEvent = {
	t: 'vend_ok';
	seq: number;
	slot: number;
	price: number;
	credit: number;
	stock: number;
};
export type VendFailedEvent = {
	t: 'vend_failed';
	seq: number;
	slot: number;
	reason: string;
	motor: string;
	credit: number;
};
export type IdleEvent = { t: 'idle'; seq: number; after_fault: boolean };
export type CatalogChangedEvent = { t: 'catalog_changed'; seq: number; slot: number };
/**
 * Proposed for HOST_PROTOCOL v1.1, not sent by the real firmware yet (only the simulator):
 * the door switch changed, and once right after attach when the door is open.
 */
export type DoorEvent = { t: 'door'; seq: number; open: boolean };

export type ControllerEvent =
	| BootEvent
	| CreditEvent
	| VendStartedEvent
	| VendStartFailedEvent
	| VendOkEvent
	| VendFailedEvent
	| IdleEvent
	| CatalogChangedEvent
	| DoorEvent;
export type ControllerFrame = Ack | ControllerEvent;

/** Any frame that passed CRC + JSON + `t` checks; fields not yet validated. */
export type RawFrame = { t: string; [k: string]: unknown };

// ---------- CRC ----------

/** CRC-16/CCITT-FALSE: poly 0x1021, init 0xFFFF, no reflection, no xorout. */
export function crc16(data: string | Uint8Array): number {
	const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
	let crc = 0xffff;
	for (const b of bytes) {
		crc ^= b << 8;
		for (let i = 0; i < 8; i++) {
			crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
		}
	}
	return crc;
}

export function crcHex(data: string | Uint8Array): string {
	return crc16(data).toString(16).toUpperCase().padStart(4, '0');
}

// ---------- framing ----------

/** Encode one frame line, without the trailing newline. */
export function encodeFrame(obj: { t: string } & Record<string, unknown>, maxBytes = MAX_JSON_BYTES): string {
	const json = JSON.stringify(obj);
	const len = Buffer.byteLength(json, 'utf8');
	if (len > maxBytes) throw new Error(`frame too long: ${len} > ${maxBytes} bytes`);
	return `~${json}*${crcHex(json)}`;
}

export type ParsedLine =
	| { kind: 'frame'; msg: RawFrame }
	| { kind: 'log'; text: string }
	| { kind: 'bad'; reason: string };

export function parseLine(line: string, maxBytes = MAX_RX_JSON_BYTES): ParsedLine {
	const text = line.endsWith('\r') ? line.slice(0, -1) : line;
	if (!text.startsWith('~')) return { kind: 'log', text };
	const star = text.lastIndexOf('*');
	if (star < 0) return { kind: 'bad', reason: 'no crc' };
	const json = text.slice(1, star);
	const crc = text.slice(star + 1);
	if (!/^[0-9A-Fa-f]{4}$/.test(crc)) return { kind: 'bad', reason: 'malformed crc' };
	if (Buffer.byteLength(json, 'utf8') > maxBytes) return { kind: 'bad', reason: 'too long' };
	if (parseInt(crc, 16) !== crc16(json)) return { kind: 'bad', reason: 'crc mismatch' };
	let msg: unknown;
	try {
		msg = JSON.parse(json);
	} catch {
		return { kind: 'bad', reason: 'bad json' };
	}
	if (!isObject(msg)) return { kind: 'bad', reason: 'not an object' };
	if (typeof msg.t !== 'string' || msg.t === '') return { kind: 'bad', reason: 'no t' };
	return { kind: 'frame', msg: msg as RawFrame };
}

// ---------- validation ----------

export function isObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}
const isInt = (v: unknown): v is number => Number.isInteger(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

export function isMachine(v: unknown): v is Machine {
	return (
		isObject(v) &&
		isInt(v.proto) &&
		isStr(v.fw) &&
		isStr(v.board) &&
		isStr(v.name) &&
		isInt(v.rows) &&
		isInt(v.cols) &&
		isInt(v.slots) &&
		isInt(v.max_stock) &&
		isStr(v.acceptor)
	);
}

export function isStatus(v: unknown): v is Status {
	return (
		isObject(v) &&
		isInt(v.credit) &&
		isStr(v.state) &&
		isInt(v.slot) &&
		isBool(v.accepting) &&
		isBool(v.host_required) &&
		isBool(v.test_mode) &&
		isInt(v.uptime)
	);
}

export function isItem(v: unknown): v is Item {
	return (
		isObject(v) &&
		isInt(v.slot) &&
		isInt(v.row) &&
		isInt(v.col) &&
		isStr(v.name) &&
		isStr(v.size) &&
		isInt(v.price) &&
		isInt(v.stock) &&
		isBool(v.available)
	);
}

/** Field checks for every controller → host frame type. Unknown types → null. */
export function validateControllerFrame(m: RawFrame): ControllerFrame | null {
	if (!isInt(m.seq) || m.seq < 0) return null;
	const ok = (() => {
		switch (m.t) {
			case 'ack':
				if (!isInt(m.id) || !isBool(m.ok)) return false;
				if (!m.ok) return isStr(m.err);
				if (m.machine !== undefined && !isMachine(m.machine)) return false;
				if (m.status !== undefined && !isStatus(m.status)) return false;
				if (m.items !== undefined && !(Array.isArray(m.items) && m.items.every(isItem))) return false;
				return true;
			case 'boot':
				return isStr(m.fw) && isStr(m.reason);
			case 'credit':
				return isInt(m.credit);
			case 'vend_started':
				return isInt(m.slot) && isInt(m.price);
			case 'vend_start_failed':
				return isInt(m.slot);
			case 'vend_ok':
				return isInt(m.slot) && isInt(m.price) && isInt(m.credit) && isInt(m.stock);
			case 'vend_failed':
				return isInt(m.slot) && isStr(m.reason) && isStr(m.motor) && isInt(m.credit);
			case 'idle':
				return isBool(m.after_fault);
			case 'catalog_changed':
				return isInt(m.slot);
			case 'door':
				return isBool(m.open);
			default:
				return false;
		}
	})();
	return ok ? (m as unknown as ControllerFrame) : null;
}

/**
 * Field checks for host → controller commands (used by the simulator).
 * Returns the command, or `bad_command` with the id when one can be read.
 */
export function validateHostCommand(
	m: RawFrame
): { ok: true; cmd: HostCommand } | { ok: false; id: number | null } {
	const id = isInt(m.id) && m.id > 0 ? m.id : null;
	if (id === null) return { ok: false, id: null };
	switch (m.t) {
		case 'hello':
			return isInt(m.proto) ? { ok: true, cmd: { t: 'hello', id, proto: m.proto } } : { ok: false, id };
		case 'ping':
		case 'get_status':
		case 'get_catalog':
			return { ok: true, cmd: { t: m.t, id } };
		case 'vend':
			return isInt(m.slot) ? { ok: true, cmd: { t: 'vend', id, slot: m.slot } } : { ok: false, id };
		default:
			return { ok: false, id };
	}
}
