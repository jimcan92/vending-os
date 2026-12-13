#!/usr/bin/env node
// Stats reporter: sends one report to the vending-stats dashboard (POST /api/ingest).
// Run by vending-report.timer every 5 minutes; the contract is vending-stats docs/INGEST.md.
//
//   node scripts/report.mjs              build the report and send it
//   node scripts/report.mjs --dry-run    print the report JSON, send nothing, save nothing
//
// Config (environment; on the kiosk from /etc/vending-os/kiosk.conf and the unit):
//   STATS_URL     ingest URL, e.g. https://vending-stats.jimcan.net/api/ingest
//                 (a bare https://host also works: /api/ingest is added)
//   STATS_TOKEN   machine token from the dashboard's "Add machine"
//                 Both empty = reporting off (exit 0). Only one set = config error (exit 1).
//   KIOSK_DB      default /var/lib/vending-os/kiosk.db  (products, slot_health)
//   VEND_DB       default /var/lib/vending-os/vend.db   (vends, cash_in, logs)
//   REPORT_STATE  default /var/lib/vending-os/report-state.json  (cursor the server returned)
//   VMCU_PORT     controller device; "sim" = simulator. Default /dev/vmcu
//   APP_DIR       folder with VERSION / package.json. Default: this repo
//
// Both databases are opened read-only; a missing file or table gives an empty list.
//
// Cursors: vends/cash_in/logs send rows with id > the cursor the server last returned,
// oldest first, at most 500 per list. The logs filter (/error|fault|fail|warn/i) runs in
// SQL (LIKE is case-insensitive for ASCII), so the 500 rows are always the next 500
// *matching* lines: non-matching lines are skipped by the query and can never stall the
// cursor, and no local "scanned up to" cursor is needed. The state file only holds the
// server's cursor, so a server reset (cursor drops) makes the machine resend history.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { hostname, uptime } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LIMIT = 500;
export const SERVICES = ['vend-daemon', 'vending-os', 'kiosk-ui'];
export const LOG_PATTERN = /error|fault|fail|warn/i;
const LOG_WORDS = ['error', 'fault', 'fail', 'warn'];
const MAX_LOG_TEXT = 1000; // keeps 500 log lines well under the 1 MB body limit
const LISTS = ['vends', 'cash_in', 'logs'];
const DEFAULT_APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function loadConfig(env = process.env) {
	const v = (k) => (env[k] ?? '').trim();
	return {
		url: v('STATS_URL'),
		token: v('STATS_TOKEN'),
		kioskDb: v('KIOSK_DB') || '/var/lib/vending-os/kiosk.db',
		vendDb: v('VEND_DB') || '/var/lib/vending-os/vend.db',
		statePath: v('REPORT_STATE') || '/var/lib/vending-os/report-state.json',
		vmcuPort: v('VMCU_PORT'),
		appDir: v('APP_DIR') || DEFAULT_APP_DIR
	};
}

/** STATS_URL as the full ingest URL: a bare origin gets /api/ingest. */
export function ingestUrl(url) {
	const u = new URL(url);
	if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(`STATS_URL must be http(s): ${url}`);
	if (u.pathname === '/' || u.pathname === '') u.pathname = '/api/ingest';
	return u.href;
}

const zeroCursor = () => ({ vends: 0, cash_in: 0, logs: 0 });

/** A cursor object with non-negative integer ids per list, or null. */
export function parseCursor(c) {
	if (!c || typeof c !== 'object') return null;
	const out = {};
	for (const k of LISTS) {
		const n = c[k] ?? 0;
		if (!Number.isSafeInteger(n) || n < 0) return null;
		out[k] = n;
	}
	return out;
}

/** Saved cursor; a missing or unreadable state file means "send from the start". */
export function readState(path) {
	try {
		const s = JSON.parse(readFileSync(path, 'utf8'));
		return { cursor: parseCursor(s?.cursor) ?? zeroCursor() };
	} catch {
		return { cursor: zeroCursor() };
	}
}

/** Write the state atomically: tmp file in the same folder, then rename over. */
export function writeState(path, state) {
	mkdirSync(dirname(path), { recursive: true });
	const tmp = `${path}.tmp-${process.pid}`;
	writeFileSync(tmp, JSON.stringify(state) + '\n', { mode: 0o640 });
	renameSync(tmp, path);
}

function openRo(path) {
	if (!path || !existsSync(path)) return null;
	return new DatabaseSync(path, { readOnly: true });
}

function hasTable(db, name) {
	return !!db?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

/** Rows of `table` (if it exists) mapped by `fn`; otherwise []. */
function rows(db, table, sql, params, fn) {
	if (!hasTable(db, table)) return [];
	return db.prepare(sql).all(...params).map(fn);
}

const num = (v) => (v === null || v === undefined ? null : Number(v));
const str = (v) => (v === null || v === undefined ? null : String(v));

export function readVendDb(path, cursor) {
	const db = openRo(path);
	try {
		const vends = rows(
			db,
			'vends',
			'SELECT id, ts, slot, price, result, reason FROM vends WHERE id > ? ORDER BY id LIMIT ?',
			[cursor.vends, LIMIT],
			(r) => ({ id: num(r.id), ts: num(r.ts), slot: num(r.slot), price: num(r.price), result: str(r.result), reason: str(r.reason) })
		);
		const cash_in = rows(
			db,
			'cash_in',
			'SELECT id, ts, amount FROM cash_in WHERE id > ? ORDER BY id LIMIT ?',
			[cursor.cash_in, LIMIT],
			(r) => ({ id: num(r.id), ts: num(r.ts), amount: num(r.amount) })
		);
		const like = LOG_WORDS.map(() => 'text LIKE ?').join(' OR ');
		const logs = rows(
			db,
			'logs',
			`SELECT id, ts, text FROM logs WHERE id > ? AND (${like}) ORDER BY id LIMIT ?`,
			[cursor.logs, ...LOG_WORDS.map((w) => `%${w}%`), LIMIT],
			(r) => ({ id: num(r.id), ts: num(r.ts), text: String(r.text).slice(0, MAX_LOG_TEXT) })
		);
		return { vends, cash_in, logs };
	} finally {
		db?.close();
	}
}

export function readKioskDb(path) {
	const db = openRo(path);
	try {
		const products = rows(
			db,
			'products',
			'SELECT slot, name, size, price, enabled, stock, max_stock FROM products ORDER BY slot',
			[],
			(r) => ({
				slot: num(r.slot),
				name: String(r.name ?? ''),
				size: String(r.size ?? ''),
				price: num(r.price),
				enabled: Number(r.enabled) !== 0,
				stock: num(r.stock),
				max_stock: num(r.max_stock)
			})
		);
		const slot_health = rows(
			db,
			'slot_health',
			'SELECT slot, status, reason, tested_at FROM slot_health ORDER BY slot',
			[],
			(r) => ({ slot: num(r.slot), status: str(r.status), reason: str(r.reason), tested_at: num(r.tested_at) })
		);
		return { products, slot_health };
	} finally {
		db?.close();
	}
}

/** APP_DIR/VERSION (trimmed), else package.json version, else "unknown". */
export function appVersion(appDir) {
	try {
		const v = readFileSync(join(appDir, 'VERSION'), 'utf8').trim();
		if (v) return v;
	} catch {}
	try {
		const v = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')).version;
		if (v) return String(v);
	} catch {}
	return 'unknown';
}

function run(cmd, args) {
	return new Promise((res) => {
		execFile(cmd, args, { timeout: 3000 }, (err, stdout) => res({ err, stdout: String(stdout ?? '') }));
	});
}

/** systemctl is-active for each service; anything unreadable is "unknown". */
export async function serviceStates() {
	// is-active exits non-zero when any unit is not active, but still prints one line per unit.
	const { stdout } = await run('systemctl', ['is-active', ...SERVICES]);
	const lines = stdout.split('\n').map((l) => l.trim());
	return Object.fromEntries(SERVICES.map((s, i) => [s, lines[i] || 'unknown']));
}

export function vmcuState(port) {
	if (port === 'sim') return 'sim';
	try {
		return existsSync(port || '/dev/vmcu') ? 'connected' : 'missing';
	} catch {
		return 'unknown';
	}
}

export async function rootLocked() {
	const { err, stdout } = await run('findmnt', ['-n', '-o', 'FSTYPE', '/']);
	return !err && stdout.trim() === 'overlay';
}

export async function collectStatus(cfg) {
	const [services, locked] = await Promise.all([serviceStates(), rootLocked()]);
	return { services, vmcu: vmcuState(cfg.vmcuPort), locked };
}

/** The full report body. `status` and `now` can be passed in (tests). */
export async function buildReport(cfg, cursor, { status, now = Date.now() } = {}) {
	const lists = readVendDb(cfg.vendDb, cursor);
	const snap = readKioskDb(cfg.kioskDb);
	return {
		v: 1,
		sent_at: now,
		machine: { hostname: hostname(), version: appVersion(cfg.appDir), uptime_s: Math.floor(uptime()) },
		status: status ?? (await collectStatus(cfg)),
		vends: lists.vends,
		cash_in: lists.cash_in,
		logs: lists.logs,
		products: snap.products,
		slot_health: snap.slot_health
	};
}

/** POST the report; returns the server's cursor or throws with a one-line reason. */
export async function sendReport(url, token, report, { timeoutMs = 15_000 } = {}) {
	let res;
	try {
		res = await fetch(ingestUrl(url), {
			method: 'POST',
			headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
			body: JSON.stringify(report),
			signal: AbortSignal.timeout(timeoutMs)
		});
	} catch (e) {
		const why = e?.name === 'TimeoutError' ? `timed out after ${timeoutMs / 1000} s` : (e?.cause?.message ?? e?.message ?? String(e));
		throw new Error(`send failed: ${why}`);
	}
	const text = await res.text().catch(() => '');
	if (!res.ok) {
		let msg = text.slice(0, 200).replace(/\s+/g, ' ').trim();
		try {
			msg = JSON.parse(text).error ?? msg;
		} catch {}
		throw new Error(`server answered ${res.status}${msg ? `: ${msg}` : ''}`);
	}
	let cursor = null;
	try {
		cursor = parseCursor(JSON.parse(text).cursor);
	} catch {}
	if (!cursor) throw new Error(`server answered ${res.status} without a valid cursor`);
	return cursor;
}

/** One reporter run. Returns the exit code; never calls process.exit. */
export async function main(argv = process.argv.slice(2), env = process.env, { status, out = console.log, err = console.error } = {}) {
	const cfg = loadConfig(env);
	const dryRun = argv.includes('--dry-run');
	try {
		if (!dryRun) {
			if (!cfg.url && !cfg.token) {
				out('stats reporting off (STATS_URL and STATS_TOKEN are empty)');
				return 0;
			}
			if (!cfg.url || !cfg.token) throw new Error('set both STATS_URL and STATS_TOKEN (or neither to turn reporting off)');
			ingestUrl(cfg.url); // validate before reading anything
		}
		const state = readState(cfg.statePath);
		const report = await buildReport(cfg, state.cursor, { status });
		if (dryRun) {
			out(JSON.stringify(report, null, 2));
			return 0;
		}
		const cursor = await sendReport(cfg.url, cfg.token, report);
		writeState(cfg.statePath, { cursor, saved_at: Date.now() });
		out(
			`sent: ${report.vends.length} vends, ${report.cash_in.length} cash_in, ${report.logs.length} logs; ` +
				`cursor vends=${cursor.vends} cash_in=${cursor.cash_in} logs=${cursor.logs}`
		);
		return 0;
	} catch (e) {
		err(`vending-report: ${e?.message ?? e}`);
		return 1;
	}
}

function isEntry() {
	if (!process.argv[1]) return false;
	try {
		return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
	} catch {
		return false;
	}
}

if (isEntry()) process.exitCode = await main();
