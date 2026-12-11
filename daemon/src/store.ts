// Local SQLite log of the controller link (node:sqlite, no native npm deps).
// The controller keeps /txns.json as the record of truth; this is a mirror.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';

export type VendResult = 'ok' | 'failed' | 'refused';

export interface VendRow {
	slot: number;
	price: number | null;
	result: VendResult;
	reason: string | null;
	creditAfter: number | null;
	stockAfter?: number | null;
}

export interface SalesItem {
	slot: number;
	qty: number;
	total: number;
}

export interface SalesRecent {
	ts: number;
	kind: 'vend' | 'cash';
	slot: number | null;
	amount: number | null;
	result: 'ok' | 'failed';
	reason: string | null;
	credit_after: number | null;
}

export interface SalesSummary {
	totals: { cash_in: number; sales: number; vends: number; failed: number };
	items: SalesItem[];
	recent: SalesRecent[];
}

export interface StoreOptions {
	/** Keep at most this many controller log lines. */
	maxLogs?: number;
	/** Keep at most this many raw frames. */
	maxFrames?: number;
}

export class Store {
	private db: DatabaseSync;
	private insFrame: StatementSync;
	private insVend: StatementSync;
	private insLog: StatementSync;
	private insCash: StatementSync;
	private readonly maxLogs: number;
	private readonly maxFrames: number;
	private logInserts = 0;
	private frameInserts = 0;

	constructor(path: string, opts: StoreOptions = {}) {
		if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
		this.maxLogs = opts.maxLogs ?? 10_000;
		this.maxFrames = opts.maxFrames ?? 100_000;
		this.db = new DatabaseSync(path);
		this.db.exec(`
			PRAGMA journal_mode = WAL;
			PRAGMA synchronous = NORMAL;
			CREATE TABLE IF NOT EXISTS frames (
				id INTEGER PRIMARY KEY,
				ts INTEGER NOT NULL,
				dir TEXT NOT NULL CHECK (dir IN ('rx','tx')),
				t TEXT NOT NULL,
				seq INTEGER,
				cmd_id INTEGER,
				raw TEXT NOT NULL
			);
			CREATE TABLE IF NOT EXISTS vends (
				id INTEGER PRIMARY KEY,
				ts INTEGER NOT NULL,
				slot INTEGER NOT NULL,
				price INTEGER,
				result TEXT NOT NULL CHECK (result IN ('ok','failed','refused')),
				reason TEXT,
				credit_after INTEGER,
				stock_after INTEGER
			);
			CREATE INDEX IF NOT EXISTS vends_ts ON vends (ts);
			CREATE TABLE IF NOT EXISTS logs (
				id INTEGER PRIMARY KEY,
				ts INTEGER NOT NULL,
				text TEXT NOT NULL
			);
			-- Bills accepted: positive credit steps seen on the link (added in v0.2; new table only).
			CREATE TABLE IF NOT EXISTS cash_in (
				id INTEGER PRIMARY KEY,
				ts INTEGER NOT NULL,
				amount INTEGER NOT NULL,
				credit_after INTEGER
			);
			CREATE INDEX IF NOT EXISTS cash_in_ts ON cash_in (ts);
		`);
		this.insFrame = this.db.prepare('INSERT INTO frames (ts, dir, t, seq, cmd_id, raw) VALUES (?, ?, ?, ?, ?, ?)');
		this.insVend = this.db.prepare(
			'INSERT INTO vends (ts, slot, price, result, reason, credit_after, stock_after) VALUES (?, ?, ?, ?, ?, ?, ?)'
		);
		this.insLog = this.db.prepare('INSERT INTO logs (ts, text) VALUES (?, ?)');
		this.insCash = this.db.prepare('INSERT INTO cash_in (ts, amount, credit_after) VALUES (?, ?, ?)');
	}

	frame(dir: 'rx' | 'tx', msg: Record<string, unknown>, raw: string): void {
		const num = (v: unknown) => (Number.isInteger(v) ? (v as number) : null);
		this.insFrame.run(Date.now(), dir, String(msg.t), num(msg.seq), num(msg.id), raw);
		if (++this.frameInserts % 500 === 0) this.trim('frames', this.maxFrames);
	}

	vend(v: VendRow): void {
		this.insVend.run(Date.now(), v.slot, v.price, v.result, v.reason, v.creditAfter, v.stockAfter ?? null);
	}

	cashIn(amount: number, creditAfter: number | null, ts = Date.now()): void {
		this.insCash.run(ts, amount, creditAfter);
	}

	log(text: string): void {
		this.insLog.run(Date.now(), text);
		if (++this.logInserts % 100 === 0) this.trim('logs', this.maxLogs);
	}

	/** Delete the oldest rows so that at most `keep` remain. */
	trim(table: 'frames' | 'logs', keep: number): void {
		this.db.prepare(`DELETE FROM ${table} WHERE id <= (SELECT MAX(id) FROM ${table}) - ?`).run(keep);
	}

	recentVends(limit = 50): Record<string, unknown>[] {
		return this.db.prepare('SELECT * FROM vends ORDER BY id DESC LIMIT ?').all(limit) as Record<string, unknown>[];
	}

	/** Sales summary for [from, to] (epoch ms, inclusive). Refused vends are not sales. */
	sales(from: number, to: number, recentLimit = 50): SalesSummary {
		const one = (sql: string) => this.db.prepare(sql).get(from, to) as Record<string, number | null>;
		const cash = one('SELECT COALESCE(SUM(amount), 0) AS v FROM cash_in WHERE ts BETWEEN ? AND ?');
		const v = one(
			`SELECT COALESCE(SUM(CASE WHEN result = 'ok' THEN price ELSE 0 END), 0) AS sales,
				SUM(result = 'ok') AS vends, SUM(result = 'failed') AS failed
			FROM vends WHERE ts BETWEEN ? AND ?`
		);
		const items = this.db
			.prepare(
				`SELECT slot, COUNT(*) AS qty, COALESCE(SUM(price), 0) AS total FROM vends
				WHERE result = 'ok' AND ts BETWEEN ? AND ? GROUP BY slot ORDER BY total DESC, qty DESC, slot`
			)
			.all(from, to) as unknown as SalesItem[];
		const recent = this.db
			.prepare(
				`SELECT * FROM (
					SELECT ts, 'vend' AS kind, slot, price AS amount, result, reason, credit_after FROM vends
						WHERE result IN ('ok','failed') AND ts BETWEEN ? AND ?
					UNION ALL
					SELECT ts, 'cash' AS kind, NULL, amount, 'ok', NULL, credit_after FROM cash_in WHERE ts BETWEEN ? AND ?
				) ORDER BY ts DESC LIMIT ?`
			)
			.all(from, to, from, to, recentLimit) as unknown as SalesRecent[];
		return {
			totals: {
				cash_in: Number(cash.v ?? 0),
				sales: Number(v.sales ?? 0),
				vends: Number(v.vends ?? 0),
				failed: Number(v.failed ?? 0)
			},
			items: items.map((i) => ({ slot: Number(i.slot), qty: Number(i.qty), total: Number(i.total) })),
			recent
		};
	}

	/** Last `limit` controller log lines, oldest first. */
	recentLogs(limit = 100): { ts: number; text: string }[] {
		const rows = this.db.prepare('SELECT ts, text FROM logs ORDER BY id DESC LIMIT ?').all(limit) as {
			ts: number;
			text: string;
		}[];
		return rows.reverse().map((r) => ({ ts: Number(r.ts), text: String(r.text) }));
	}

	count(table: 'frames' | 'vends' | 'logs' | 'cash_in'): number {
		const row = this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
		return Number(row.n);
	}

	close(): void {
		if (this.db.isOpen) this.db.close();
	}
}

/** Mirror controller traffic into the store. Pings and their acks are skipped (noise). */
export function recordController(store: Store, c: import('./controller.js').Controller): void {
	const pingIds = new Set<number>();
	const safe = (fn: () => void) => {
		try {
			fn();
		} catch (e) {
			console.error('[store]', (e as Error).message);
		}
	};
	c.on('frame', (dir, msg, raw) => {
		if (dir === 'tx' && msg.t === 'ping') {
			pingIds.add(msg.id as number);
			if (pingIds.size > 100) pingIds.clear(); // unanswered pings: don't grow forever
			return;
		}
		if (dir === 'rx' && msg.t === 'ack' && pingIds.delete(msg.id as number)) return;
		// A bill shows up as a credit event above the credit we knew. 'frame' fires before the
		// controller applies the event, so c.state still holds the previous credit here.
		if (dir === 'rx' && msg.t === 'credit' && Number.isInteger(msg.credit)) {
			const before = c.state.status?.credit;
			const after = msg.credit as number;
			if (typeof before === 'number' && after > before) safe(() => store.cashIn(after - before, after));
		}
		safe(() => store.frame(dir, msg, raw));
	});
	c.on('log', (text) => safe(() => store.log(text)));
	c.on('event', (ev) => {
		if (ev.t === 'vend_ok') {
			safe(() =>
				store.vend({ slot: ev.slot, price: ev.price, result: 'ok', reason: null, creditAfter: ev.credit, stockAfter: ev.stock })
			);
		} else if (ev.t === 'vend_failed') {
			const price = c.state.catalog.find((i) => i.slot === ev.slot)?.price ?? null;
			safe(() =>
				store.vend({ slot: ev.slot, price, result: 'failed', reason: `${ev.motor}: ${ev.reason}`, creditAfter: ev.credit })
			);
		}
	});
	c.on('vend_refused', (slot, err) => {
		const price = c.state.catalog.find((i) => i.slot === slot)?.price ?? null;
		safe(() => store.vend({ slot, price, result: 'refused', reason: err, creditAfter: c.state.status?.credit ?? null }));
	});
}
