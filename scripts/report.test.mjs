// node --test scripts/report.test.mjs
// The stats reporter: report shape (vending-stats docs/INGEST.md), cursor filtering, the
// 500-row limit, the logs filter, and the send/save-cursor flow against a local HTTP server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildReport, ingestUrl, LIMIT, loadConfig, main, readState, writeState } from './report.mjs';

const STATUS = { services: { 'vend-daemon': 'active', 'vending-os': 'active', 'kiosk-ui': 'inactive' }, vmcu: 'sim', locked: false };

function fixture() {
	const dir = mkdtempSync(join(tmpdir(), 'report-test-'));
	const vend = new DatabaseSync(join(dir, 'vend.db'));
	vend.exec(`
		CREATE TABLE vends (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, slot INTEGER NOT NULL, price INTEGER,
			result TEXT NOT NULL, reason TEXT, credit_after INTEGER, stock_after INTEGER);
		CREATE TABLE logs (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, text TEXT NOT NULL);
		CREATE TABLE cash_in (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, amount INTEGER NOT NULL, credit_after INTEGER);
	`);
	const iv = vend.prepare('INSERT INTO vends (ts, slot, price, result, reason, credit_after) VALUES (?, ?, ?, ?, ?, ?)');
	iv.run(1000, 3, 25, 'ok', null, 0);
	iv.run(2000, 4, 30, 'failed', 'motor timeout', 30);
	iv.run(3000, 5, 20, 'refused', 'no credit', 0);
	const ic = vend.prepare('INSERT INTO cash_in (ts, amount, credit_after) VALUES (?, ?, ?)');
	ic.run(900, 20, 20);
	ic.run(950, 50, 70);
	const il = vend.prepare('INSERT INTO logs (ts, text) VALUES (?, ?)');
	il.run(100, '[vmcu] attached'); // 1: no match
	il.run(200, '[vmcu] serial ERROR on read'); // 2
	il.run(300, 'heartbeat ok'); // 3: no match
	il.run(400, 'Motor FAULT slot 4'); // 4
	il.run(500, 'warning: low voltage'); // 5
	il.run(600, 'vend failed'); // 6
	vend.close();

	const kiosk = new DatabaseSync(join(dir, 'kiosk.db'));
	kiosk.exec(`
		CREATE TABLE products (slot INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT '', size TEXT NOT NULL DEFAULT '',
			price INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1, stock INTEGER NOT NULL DEFAULT 0,
			max_stock INTEGER NOT NULL DEFAULT 5, image TEXT, updated_at INTEGER NOT NULL, updated_by INTEGER);
		CREATE TABLE slot_health (slot INTEGER PRIMARY KEY, status TEXT NOT NULL, reason TEXT, motor TEXT,
			source TEXT NOT NULL, tested_at INTEGER NOT NULL, tested_by INTEGER);
	`);
	const ip = kiosk.prepare('INSERT INTO products (slot, name, size, price, enabled, stock, max_stock, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0)');
	ip.run(3, 'Coke', '330ml', 25, 1, 2, 5);
	ip.run(4, 'Water', '500ml', 30, 0, 0, 6);
	kiosk.prepare('INSERT INTO slot_health (slot, status, reason, source, tested_at) VALUES (?, ?, ?, ?, ?)').run(4, 'fault', 'motor timeout', 'test', 1797110000000);
	kiosk.close();

	writeFileSync(join(dir, 'VERSION'), 'abc1234 2026-12-13\n');
	const env = {
		KIOSK_DB: join(dir, 'kiosk.db'),
		VEND_DB: join(dir, 'vend.db'),
		REPORT_STATE: join(dir, 'state.json'),
		APP_DIR: dir,
		VMCU_PORT: 'sim'
	};
	return { dir, env, cfg: loadConfig(env), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Local ingest server. `respond(body)` returns [status, json]. */
async function server(respond) {
	const requests = [];
	const srv = createServer((req, res) => {
		let data = '';
		req.on('data', (c) => (data += c));
		req.on('end', () => {
			const body = JSON.parse(data);
			requests.push({ method: req.method, url: req.url, auth: req.headers.authorization, type: req.headers['content-type'], body });
			const [status, json] = respond(body);
			res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(json));
		});
	});
	await new Promise((r) => srv.listen(0, '127.0.0.1', r));
	const { port } = srv.address();
	return { url: `http://127.0.0.1:${port}/api/ingest`, requests, close: () => new Promise((r) => srv.close(r)) };
}

const quiet = { status: STATUS, out: () => {}, err: () => {} };

test('report matches the ingest contract', async () => {
	const f = fixture();
	try {
		const r = await buildReport(f.cfg, { vends: 0, cash_in: 0, logs: 0 }, { status: STATUS, now: 42 });
		assert.deepEqual(Object.keys(r).sort(), ['cash_in', 'logs', 'machine', 'products', 'sent_at', 'slot_health', 'status', 'v', 'vends'].sort());
		assert.equal(r.v, 1);
		assert.equal(r.sent_at, 42);
		assert.equal(r.machine.version, 'abc1234 2026-12-13');
		assert.equal(typeof r.machine.hostname, 'string');
		assert.ok(Number.isInteger(r.machine.uptime_s));
		assert.deepEqual(r.status, STATUS);
		assert.deepEqual(r.vends[1], { id: 2, ts: 2000, slot: 4, price: 30, result: 'failed', reason: 'motor timeout' });
		assert.deepEqual(r.vends.map((v) => v.id), [1, 2, 3]);
		assert.deepEqual(r.cash_in, [{ id: 1, ts: 900, amount: 20 }, { id: 2, ts: 950, amount: 50 }]);
		assert.deepEqual(r.logs.map((l) => l.id), [2, 4, 5, 6]);
		assert.deepEqual(r.logs[0], { id: 2, ts: 200, text: '[vmcu] serial ERROR on read' });
		assert.deepEqual(r.products, [
			{ slot: 3, name: 'Coke', size: '330ml', price: 25, enabled: true, stock: 2, max_stock: 5 },
			{ slot: 4, name: 'Water', size: '500ml', price: 30, enabled: false, stock: 0, max_stock: 6 }
		]);
		assert.deepEqual(r.slot_health, [{ slot: 4, status: 'fault', reason: 'motor timeout', tested_at: 1797110000000 }]);
	} finally {
		f.cleanup();
	}
});

test('cursor filters rows; logs skip non-matching lines past the cursor', async () => {
	const f = fixture();
	try {
		const r = await buildReport(f.cfg, { vends: 2, cash_in: 2, logs: 4 }, { status: STATUS });
		assert.deepEqual(r.vends.map((v) => v.id), [3]);
		assert.deepEqual(r.cash_in, []);
		assert.deepEqual(r.logs.map((l) => l.id), [5, 6]);
		// Only non-matching lines after the cursor: nothing to send, and the next matching line is found later.
		const db = new DatabaseSync(f.env.VEND_DB);
		const il = db.prepare('INSERT INTO logs (ts, text) VALUES (?, ?)');
		db.exec('BEGIN');
		for (let i = 0; i < LIMIT + 50; i++) il.run(1000 + i, `heartbeat ${i}`);
		il.run(9999, 'late fault'); // id 6 + 550 + 1 = 557
		db.exec('COMMIT');
		db.close();
		const r2 = await buildReport(f.cfg, { vends: 3, cash_in: 2, logs: 6 }, { status: STATUS });
		assert.deepEqual(r2.logs.map((l) => l.id), [557]);
	} finally {
		f.cleanup();
	}
});

test(`at most ${LIMIT} rows per list, oldest first`, async () => {
	const f = fixture();
	try {
		const db = new DatabaseSync(f.env.VEND_DB);
		const iv = db.prepare("INSERT INTO vends (ts, slot, price, result) VALUES (?, 1, 10, 'ok')");
		db.exec('BEGIN');
		for (let i = 0; i < LIMIT + 20; i++) iv.run(i);
		db.exec('COMMIT');
		db.close();
		const r = await buildReport(f.cfg, { vends: 0, cash_in: 0, logs: 0 }, { status: STATUS });
		assert.equal(r.vends.length, LIMIT);
		assert.equal(r.vends[0].id, 1);
		assert.equal(r.vends.at(-1).id, LIMIT);
	} finally {
		f.cleanup();
	}
});

test('missing databases and tables give empty lists', async () => {
	const f = fixture();
	try {
		new DatabaseSync(join(f.dir, 'empty.db')).close();
		const cfg = { ...f.cfg, vendDb: join(f.dir, 'nope.db'), kioskDb: join(f.dir, 'empty.db') };
		const r = await buildReport(cfg, { vends: 0, cash_in: 0, logs: 0 }, { status: STATUS });
		assert.deepEqual([r.vends, r.cash_in, r.logs, r.products, r.slot_health], [[], [], [], [], []]);
		assert.equal(existsSync(join(f.dir, 'nope.db')), false, 'read-only open must not create the file');
	} finally {
		f.cleanup();
	}
});

test('2xx: sends with the token, saves the returned cursor, next run sends only newer rows', async () => {
	const f = fixture();
	const srv = await server(() => [200, { ok: true, cursor: { vends: 3, cash_in: 2, logs: 6 } }]);
	try {
		const env = { ...f.env, STATS_URL: srv.url, STATS_TOKEN: 'tok123' };
		assert.equal(await main([], env, quiet), 0);
		assert.equal(srv.requests.length, 1);
		const req = srv.requests[0];
		assert.equal(req.method, 'POST');
		assert.equal(req.url, '/api/ingest');
		assert.equal(req.auth, 'Bearer tok123');
		assert.equal(req.type, 'application/json');
		assert.equal(req.body.vends.length, 3);
		assert.deepEqual(readState(f.env.REPORT_STATE).cursor, { vends: 3, cash_in: 2, logs: 6 });
		assert.ok(!existsSync(`${f.env.REPORT_STATE}.tmp-${process.pid}`));

		assert.equal(await main([], env, quiet), 0);
		const b = srv.requests[1].body;
		assert.deepEqual([b.vends, b.cash_in, b.logs], [[], [], []]);
		assert.equal(b.products.length, 2, 'snapshot is sent every time');
	} finally {
		await srv.close();
		f.cleanup();
	}
});

test('non-2xx or a reply without a cursor: exit 1, state unchanged', async () => {
	const f = fixture();
	writeState(f.env.REPORT_STATE, { cursor: { vends: 1, cash_in: 0, logs: 0 } });
	const before = readFileSync(f.env.REPORT_STATE, 'utf8');
	let reply = [401, { error: 'unknown token' }];
	const srv = await server(() => reply);
	try {
		const errs = [];
		const env = { ...f.env, STATS_URL: srv.url, STATS_TOKEN: 'bad' };
		assert.equal(await main([], env, { ...quiet, err: (m) => errs.push(m) }), 1);
		assert.match(errs[0], /401: unknown token/);
		assert.equal(srv.requests[0].body.vends[0].id, 2, 'sends from the saved cursor');
		assert.equal(readFileSync(f.env.REPORT_STATE, 'utf8'), before);

		reply = [200, { ok: true }];
		assert.equal(await main([], env, quiet), 1);
		assert.equal(readFileSync(f.env.REPORT_STATE, 'utf8'), before);
	} finally {
		await srv.close();
		f.cleanup();
	}
});

test('unreachable server: exit 1, state unchanged', async () => {
	const f = fixture();
	const srv = await server(() => [200, {}]);
	const url = srv.url;
	await srv.close(); // nothing listens on that port now
	try {
		const errs = [];
		assert.equal(await main([], { ...f.env, STATS_URL: url, STATS_TOKEN: 't' }, { ...quiet, err: (m) => errs.push(m) }), 1);
		assert.match(errs[0], /send failed/);
		assert.equal(existsSync(f.env.REPORT_STATE), false);
	} finally {
		f.cleanup();
	}
});

test('STATS_URL and STATS_TOKEN empty: reporting off, no request; only one set: error', async () => {
	const f = fixture();
	const srv = await server(() => [200, { ok: true, cursor: { vends: 0, cash_in: 0, logs: 0 } }]);
	try {
		const out = [];
		assert.equal(await main([], { ...f.env, STATS_URL: '', STATS_TOKEN: ' ' }, { ...quiet, out: (m) => out.push(m) }), 0);
		assert.match(out[0], /stats reporting off/);
		assert.equal(await main([], { ...f.env, STATS_URL: srv.url }, quiet), 1);
		assert.equal(srv.requests.length, 0);
		assert.equal(existsSync(f.env.REPORT_STATE), false);
	} finally {
		await srv.close();
		f.cleanup();
	}
});

test('--dry-run prints the report and sends nothing', async () => {
	const f = fixture();
	const srv = await server(() => [200, { ok: true, cursor: { vends: 0, cash_in: 0, logs: 0 } }]);
	try {
		const out = [];
		assert.equal(await main(['--dry-run'], { ...f.env, STATS_URL: srv.url, STATS_TOKEN: 't' }, { ...quiet, out: (m) => out.push(m) }), 0);
		assert.equal(JSON.parse(out[0]).vends.length, 3);
		assert.equal(srv.requests.length, 0);
		assert.equal(existsSync(f.env.REPORT_STATE), false);
	} finally {
		await srv.close();
		f.cleanup();
	}
});

test('ingest URL: bare origin gets /api/ingest, full URL kept', () => {
	assert.equal(ingestUrl('https://stats.example.net'), 'https://stats.example.net/api/ingest');
	assert.equal(ingestUrl('https://stats.example.net/api/ingest'), 'https://stats.example.net/api/ingest');
	assert.throws(() => ingestUrl('ftp://x'));
});
