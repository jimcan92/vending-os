// VMCU host protocol v2 — see vmcu/docs/HOST_PROTOCOL.md (the contract).
// Frame: ~<json>*<CRC-16/CCITT-FALSE as 4 hex>\n
//
// v2: the controller is an I/O controller (credit, bill acceptor, motors, LEDs, buzzer,
// door switch). It knows nothing about products; the host owns catalog, prices and stock.

export const PROTO_VERSION = 2;
/** Spec limit for the JSON part of a frame. Enforced on what we send. */
export const MAX_JSON_BYTES = 1024;
/** Limit we accept on receive. v2 frames all fit in 1024 bytes; we stay lenient on input. */
export const MAX_RX_JSON_BYTES = 64 * 1024;

/** Highest price the controller accepts in a `vend` (pesos). */
export const MAX_PRICE = 10000;
export const MAX_REASON_BYTES = 40;

// ---------- objects ----------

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

export type MotorState = 'idle' | 'starting' | 'vending' | 'testing' | 'fault';
export type LastVendResult = 'ok' | 'failed' | 'start_failed' | 'test_ok' | 'test_failed';

export interface LastVend {
	slot: number;
	price: number;
	result: LastVendResult | string;
	seq: number;
}

export interface Status {
	credit: number;
	state: MotorState | string;
	slot: number;
	accepting: boolean;
	door_open: boolean;
	uptime: number;
	wifi?: { connected: boolean; ip?: string | null };
	last_vend?: LastVend | null;
}

// ---------- LED / buzzer ----------

export const LED_TARGETS = ['status', 'rgb'] as const;
export const LED_MODES = ['off', 'on', 'blink', 'pulse'] as const;
export type LedTarget = (typeof LED_TARGETS)[number];
export type LedMode = (typeof LED_MODES)[number];

export type LedSpec = {
	target: LedTarget;
	mode: LedMode;
	/** `#RRGGBB`, rgb only. */
	color?: string;
	/** 200..5000, for blink and pulse. */
	period_ms?: number;
};

export const BUZZ_PATTERNS = ['ok', 'bill', 'vend', 'error', 'attention'] as const;
export type BuzzPattern = (typeof BUZZ_PATTERNS)[number];
export type Tone = [freq: number, ms: number];
export type BuzzSpec = { pattern: BuzzPattern } | { tones: Tone[] };

// ---------- host -> controller ----------

export type HelloCmd = { t: 'hello'; id: number; proto: number };
export type PingCmd = { t: 'ping'; id: number };
export type GetStatusCmd = { t: 'get_status'; id: number };
export type VendCmd = { t: 'vend'; id: number; slot: number; price: number };
export type TestMotorCmd = { t: 'test_motor'; id: number; slot: number };
export type AcceptCmd = { t: 'accept'; id: number; on: boolean };
export type LedCmd = { t: 'led'; id: number } & LedSpec;
export type BuzzCmd = { t: 'buzz'; id: number } & BuzzSpec;
export type ClearCreditCmd = { t: 'clear_credit'; id: number; reason: string };
export type HostCommand =
	| HelloCmd
	| PingCmd
	| GetStatusCmd
	| VendCmd
	| TestMotorCmd
	| AcceptCmd
	| LedCmd
	| BuzzCmd
	| ClearCreditCmd;
export type CommandType = HostCommand['t'];
/** A command without its id; the controller client assigns ids. */
export type CommandBody = HostCommand extends infer C ? (C extends HostCommand ? Omit<C, 'id'> : never) : never;

export type AckError =
	| 'bad_command'
	| 'proto'
	| 'not_attached'
	| 'invalid_slot'
	| 'invalid_price'
	| 'no_credit'
	| 'busy'
	| 'door_open'
	| 'start_failed';

// ---------- controller -> host ----------

export type AckOk = { t: 'ack'; seq: number; id: number; ok: true } & {
	machine?: Machine;
	status?: Status;
	slot?: number;
	price?: number;
	accepting?: boolean;
	cleared?: number;
};
export type AckErr = { t: 'ack'; seq: number; id: number; ok: false; err: AckError | string };
export type Ack = AckOk | AckErr;

export type CreditSource = 'bill' | 'vend' | 'clear';

export type BootEvent = { t: 'boot'; seq: number; fw: string; reason: string; credit: number };
export type BillEvent = { t: 'bill'; seq: number; amount: number };
export type CreditEvent = { t: 'credit'; seq: number; credit: number; source: CreditSource | string };
export type AcceptingEvent = { t: 'accepting'; seq: number; accepting: boolean };
export type DoorEvent = { t: 'door'; seq: number; open: boolean };
export type VendStartedEvent = { t: 'vend_started'; seq: number; slot: number; price: number };
export type VendStartFailedEvent = { t: 'vend_start_failed'; seq: number; slot: number; reason: string };
export type VendOkEvent = { t: 'vend_ok'; seq: number; slot: number; price: number; credit: number };
export type VendFailedEvent = {
	t: 'vend_failed';
	seq: number;
	slot: number;
	reason: string;
	motor: string;
	credit: number;
};
export type TestDoneEvent = { t: 'test_done'; seq: number; slot: number; ok: boolean; motor: string };
export type IdleEvent = { t: 'idle'; seq: number; after_fault: boolean };

export type ControllerEvent =
	| BootEvent
	| BillEvent
	| CreditEvent
	| AcceptingEvent
	| DoorEvent
	| VendStartedEvent
	| VendStartFailedEvent
	| VendOkEvent
	| VendFailedEvent
	| TestDoneEvent
	| IdleEvent;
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
const optBool = (v: unknown) => v === undefined || isBool(v);
const optInt = (v: unknown) => v === undefined || isInt(v);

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
		isStr(v.acceptor) &&
		optBool(v.door_sensor)
	);
}

export function isLastVend(v: unknown): v is LastVend {
	return isObject(v) && isInt(v.slot) && isInt(v.price) && isStr(v.result) && isInt(v.seq);
}

export function isStatus(v: unknown): v is Status {
	return (
		isObject(v) &&
		isInt(v.credit) &&
		isStr(v.state) &&
		isInt(v.slot) &&
		isBool(v.accepting) &&
		isBool(v.door_open) &&
		isInt(v.uptime) &&
		(v.wifi === undefined ||
			(isObject(v.wifi) && isBool(v.wifi.connected) && (v.wifi.ip === undefined || v.wifi.ip === null || isStr(v.wifi.ip)))) &&
		(v.last_vend === undefined || v.last_vend === null || isLastVend(v.last_vend))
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
				return optInt(m.slot) && optInt(m.price) && optBool(m.accepting) && optInt(m.cleared);
			case 'boot':
				return isStr(m.fw) && isStr(m.reason) && isInt(m.credit);
			case 'bill':
				return isInt(m.amount);
			case 'credit':
				return isInt(m.credit) && isStr(m.source);
			case 'accepting':
				return isBool(m.accepting);
			case 'door':
				return isBool(m.open);
			case 'vend_started':
				return isInt(m.slot) && isInt(m.price);
			case 'vend_start_failed':
				return isInt(m.slot) && isStr(m.reason);
			case 'vend_ok':
				return isInt(m.slot) && isInt(m.price) && isInt(m.credit);
			case 'vend_failed':
				return isInt(m.slot) && isStr(m.reason) && isStr(m.motor) && isInt(m.credit);
			case 'test_done':
				return isInt(m.slot) && isBool(m.ok) && isStr(m.motor);
			case 'idle':
				return isBool(m.after_fault);
			default:
				return false;
		}
	})();
	return ok ? (m as unknown as ControllerFrame) : null;
}

/** Validate the LED fields of a `led` command (or a UI request). null = invalid. */
export function validateLed(m: Record<string, unknown>): LedSpec | null {
	const { target, mode, color, period_ms } = m;
	if (!LED_TARGETS.includes(target as LedTarget)) return null;
	if (!LED_MODES.includes(mode as LedMode)) return null;
	if (period_ms !== undefined && !(isInt(period_ms) && period_ms >= 200 && period_ms <= 5000)) return null;
	const spec: LedSpec = { target: target as LedTarget, mode: mode as LedMode };
	if (target === 'rgb' && color !== undefined) {
		if (!(isStr(color) && /^#[0-9A-Fa-f]{6}$/.test(color))) return null;
		spec.color = color;
	}
	// `color` on the status LED is ignored (it has one colour).
	if (period_ms !== undefined) spec.period_ms = period_ms;
	return spec;
}

/** Validate the fields of a `buzz` command: exactly one of `pattern` or `tones`. null = invalid. */
export function validateBuzz(m: Record<string, unknown>): BuzzSpec | null {
	const { pattern, tones } = m;
	if ((pattern === undefined) === (tones === undefined)) return null;
	if (pattern !== undefined) {
		return BUZZ_PATTERNS.includes(pattern as BuzzPattern) ? { pattern: pattern as BuzzPattern } : null;
	}
	if (!Array.isArray(tones) || tones.length < 1 || tones.length > 16) return null;
	let total = 0;
	const out: Tone[] = [];
	for (const tn of tones) {
		if (!Array.isArray(tn) || tn.length !== 2) return null;
		const [f, ms] = tn as unknown[];
		if (!isInt(f) || !(f === 0 || (f >= 200 && f <= 8000))) return null;
		if (!isInt(ms) || ms < 10 || ms > 2000) return null;
		total += ms;
		out.push([f, ms]);
	}
	return total <= 5000 ? { tones: out } : null;
}

export function validReason(v: unknown): v is string {
	return isStr(v) && Buffer.byteLength(v, 'utf8') <= MAX_REASON_BYTES;
}

/**
 * Field checks for host → controller commands (used by the simulator).
 * Types and the led/buzz/reason ranges are checked here (`bad_command`); slot and price
 * ranges are left to the vend checks (`invalid_slot`, `invalid_price`).
 */
export function validateHostCommand(
	m: RawFrame
): { ok: true; cmd: HostCommand } | { ok: false; id: number | null } {
	const id = isInt(m.id) && m.id > 0 ? m.id : null;
	if (id === null) return { ok: false, id: null };
	const bad = { ok: false as const, id };
	switch (m.t) {
		case 'hello':
			return isInt(m.proto) ? { ok: true, cmd: { t: 'hello', id, proto: m.proto } } : bad;
		case 'ping':
		case 'get_status':
			return { ok: true, cmd: { t: m.t, id } };
		case 'vend':
			return isInt(m.slot) && isInt(m.price) ? { ok: true, cmd: { t: 'vend', id, slot: m.slot, price: m.price } } : bad;
		case 'test_motor':
			return isInt(m.slot) ? { ok: true, cmd: { t: 'test_motor', id, slot: m.slot } } : bad;
		case 'accept':
			return isBool(m.on) ? { ok: true, cmd: { t: 'accept', id, on: m.on } } : bad;
		case 'led': {
			const spec = validateLed(m);
			return spec ? { ok: true, cmd: { t: 'led', id, ...spec } } : bad;
		}
		case 'buzz': {
			const spec = validateBuzz(m);
			return spec ? { ok: true, cmd: { t: 'buzz', id, ...spec } } : bad;
		}
		case 'clear_credit':
			return validReason(m.reason) ? { ok: true, cmd: { t: 'clear_credit', id, reason: m.reason } } : bad;
		default:
			return bad;
	}
}
