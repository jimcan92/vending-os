import { EventEmitter } from 'node:events';
import type { Simulator } from './simulator.js';

export type TransportEvents = {
	open: [];
	close: [reason: string];
	line: [line: string];
	/** Non-fatal problem (open failed, oversized line, write error). */
	error: [err: Error];
};

/** A bidirectional line link to the controller. Lines carry no trailing newline. */
export interface LineTransport extends EventEmitter<TransportEvents> {
	readonly isOpen: boolean;
	readonly description: string;
	start(): void;
	stop(): Promise<void>;
	/** Returns false if the link is not open (the line is dropped). */
	writeLine(line: string): boolean;
}

/** Splits a byte/char stream into lines on \n. Guards against unbounded growth. */
export class LineSplitter {
	private buf = '';
	constructor(
		private readonly onLine: (line: string) => void,
		private readonly onOverflow: (dropped: number) => void = () => {},
		private readonly maxLine = 128 * 1024
	) {}

	push(chunk: string): void {
		this.buf += chunk;
		let nl: number;
		while ((nl = this.buf.indexOf('\n')) >= 0) {
			const line = this.buf.slice(0, nl);
			this.buf = this.buf.slice(nl + 1);
			this.onLine(line);
		}
		if (this.buf.length > this.maxLine) {
			this.onOverflow(this.buf.length);
			this.buf = '';
		}
	}

	reset(): void {
		this.buf = '';
	}
}

// ---------------------------------------------------------------- serial

export interface SerialOptions {
	path: string;
	baudRate?: number;
	minBackoffMs?: number;
	maxBackoffMs?: number;
}

/**
 * USB CDC link via `serialport`. Re-opens with exponential backoff when the
 * device is missing, fails to open, or disappears (USB unplug, controller reset).
 */
export class SerialTransport extends EventEmitter<TransportEvents> implements LineTransport {
	private port: import('serialport').SerialPort | null = null;
	private stopped = true;
	private timer: NodeJS.Timeout | null = null;
	private backoff: number;
	private readonly splitter: LineSplitter;
	readonly description: string;

	constructor(private readonly opts: SerialOptions) {
		super();
		this.backoff = opts.minBackoffMs ?? 500;
		this.description = `serial ${opts.path}`;
		this.splitter = new LineSplitter(
			(l) => this.emit('line', l),
			(n) => this.emit('error', new Error(`dropped ${n} bytes without newline`))
		);
	}

	get isOpen(): boolean {
		return this.port?.isOpen ?? false;
	}

	start(): void {
		if (!this.stopped) return;
		this.stopped = false;
		void this.open();
	}

	private async open(): Promise<void> {
		this.timer = null;
		if (this.stopped) return;
		// Lazy import so the simulator path never loads the native binding.
		const { SerialPort } = await import('serialport');
		const port = new SerialPort({
			path: this.opts.path,
			baudRate: this.opts.baudRate ?? 115200,
			autoOpen: false
		});
		port.setEncoding('utf8');
		port.open((err) => {
			if (err) {
				this.emit('error', new Error(`open ${this.opts.path}: ${err.message}`));
				this.scheduleReopen();
				return;
			}
			if (this.stopped) {
				port.close();
				return;
			}
			this.port = port;
			this.backoff = this.opts.minBackoffMs ?? 500;
			this.splitter.reset();
			port.on('data', (chunk: string) => this.splitter.push(chunk));
			port.on('error', (e) => this.emit('error', e));
			port.on('close', (e?: Error | null) => {
				this.port = null;
				this.emit('close', e?.message ?? 'closed');
				this.scheduleReopen();
			});
			this.emit('open');
		});
	}

	private scheduleReopen(): void {
		if (this.stopped || this.timer) return;
		const delay = this.backoff;
		this.backoff = Math.min(this.backoff * 2, this.opts.maxBackoffMs ?? 10_000);
		this.timer = setTimeout(() => void this.open(), delay);
	}

	writeLine(line: string): boolean {
		const port = this.port;
		if (!port?.isOpen) return false;
		port.write(line + '\n', (err) => {
			if (err) this.emit('error', new Error(`write: ${err.message}`));
		});
		return true;
	}

	async stop(): Promise<void> {
		this.stopped = true;
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
		const port = this.port;
		this.port = null;
		if (port?.isOpen) {
			port.removeAllListeners('close');
			await new Promise<void>((resolve) => port.close(() => resolve()));
			this.emit('close', 'stopped');
		}
	}
}

// ---------------------------------------------------------------- simulator link

/**
 * In-process link to a Simulator. Output goes through the same LineSplitter as
 * serial (the simulator writes `...\r\n`), delivered asynchronously like a real port.
 */
export class SimTransport extends EventEmitter<TransportEvents> implements LineTransport {
	private open = false;
	private readonly splitter = new LineSplitter((l) => this.emit('line', l));
	readonly description = 'simulator';

	constructor(readonly sim: Simulator) {
		super();
		sim.setOutput((text) => {
			if (this.open) setImmediate(() => this.open && this.splitter.push(text));
		});
	}

	get isOpen(): boolean {
		return this.open;
	}

	start(): void {
		if (this.open) return;
		this.open = true;
		this.sim.powerOn();
		setImmediate(() => this.open && this.emit('open'));
	}

	writeLine(line: string): boolean {
		if (!this.open) return false;
		setImmediate(() => this.open && this.sim.receiveLine(line));
		return true;
	}

	async stop(): Promise<void> {
		if (!this.open) return;
		this.open = false;
		this.sim.powerOff();
		this.emit('close', 'stopped');
	}
}
