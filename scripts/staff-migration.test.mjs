// node --test scripts/staff-migration.test.mjs
// An old-schema kiosk.db (role CHECK without 'admin') is migrated on open, keeps its rows, ids
// and PIN hashes, gains the admin role, and is left alone when opened again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { addStaff, findByPin, hashPin, listStaff, openKioskDb, verifyPin } from '../src/lib/server/staff-core.js';

const OLD_SCHEMA = `
	CREATE TABLE staff (
		id INTEGER PRIMARY KEY,
		name TEXT NOT NULL,
		role TEXT NOT NULL CHECK (role IN ('owner','staff')),
		pin_hash TEXT NOT NULL,
		created_at INTEGER NOT NULL,
		disabled INTEGER NOT NULL DEFAULT 0
	);
	CREATE INDEX staff_role ON staff (role);
	CREATE TABLE sessions (
		token_hash TEXT PRIMARY KEY,
		staff_id INTEGER,
		kind TEXT NOT NULL CHECK (kind IN ('pin','door')),
		created_at INTEGER NOT NULL,
		last_seen INTEGER NOT NULL,
		expires_at INTEGER NOT NULL
	);
	CREATE TABLE audit (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, ip TEXT, kind TEXT NOT NULL, staff_id INTEGER, detail TEXT);
	CREATE INDEX audit_ts ON audit (ts);
`;

const staffSql = (db) => db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='staff'").get().sql;
const rows = (db) => db.prepare('SELECT * FROM staff ORDER BY id').all().map((r) => ({ ...r }));
const backups = (dir) => readdirSync(dir).filter((f) => f.startsWith('kiosk.db.bak-'));

test('old staff table is migrated once, data intact, admin insertable', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'staff-mig-'));
	const path = join(dir, 'kiosk.db');
	try {
		// 1. An old database: owner #3, staff #7 (gaps in ids on purpose), a disabled staff, audit and a session.
		const old = new DatabaseSync(path);
		old.exec(OLD_SCHEMA);
		const ins = old.prepare('INSERT INTO staff (id, name, role, pin_hash, created_at, disabled) VALUES (?, ?, ?, ?, ?, ?)');
		ins.run(3, 'Owner', 'owner', await hashPin('111111'), 1000, 0);
		ins.run(7, 'Clerk', 'staff', await hashPin('222222'), 2000, 0);
		ins.run(9, 'Gone', 'staff', await hashPin('333333'), 3000, 1);
		old.prepare('INSERT INTO audit (ts, ip, kind, staff_id, detail) VALUES (?, ?, ?, ?, ?)').run(1, 'cli', 'staff_added', 3, '#3 Owner (owner)');
		old.prepare('INSERT INTO audit (ts, ip, kind, staff_id, detail) VALUES (?, ?, ?, ?, ?)').run(2, 'cli', 'staff_added', 7, '#7 Clerk (staff)');
		old.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?)').run('tok', 7, 'pin', 1, 1, 9e15);
		assert.throws(() => ins.run(10, 'X', 'admin', 'h', 1, 0), /CHECK/);
		const before = rows(old);
		old.close();

		// 2. First open migrates (and backs up).
		let db = openKioskDb(path);
		assert.match(staffSql(db), /'owner','admin','staff'/);
		assert.deepEqual(rows(db), before, 'rows, ids and PIN hashes unchanged');
		assert.equal(backups(dir).length, 1, 'one backup written');
		const bak = new DatabaseSync(join(dir, backups(dir)[0]), { readOnly: true });
		assert.deepEqual(rows(bak), before, 'backup holds the old rows');
		assert.doesNotMatch(staffSql(bak), /admin/);
		bak.close();
		assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='staff_role'").get(), 'index recreated');
		assert.equal(db.prepare('SELECT COUNT(*) AS n FROM audit').get().n, 2, 'audit kept');
		assert.equal(db.prepare('SELECT staff_id FROM sessions').get().staff_id, 7, 'session kept');
		assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1, 'foreign keys back on');
		assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
		assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
		assert.equal((await findByPin(db, '111111'))?.id, 3, 'owner PIN still works');
		assert.equal((await findByPin(db, '222222'))?.id, 7, 'staff PIN still works');
		assert.ok(await verifyPin('333333', before.find((r) => r.id === 9).pin_hash));

		const adminId = await addStaff(db, { name: 'Admin', role: 'admin', pin: '444444' });
		assert.equal(adminId, 10, 'new ids continue after the highest');
		assert.throws(() => db.prepare("INSERT INTO staff (name, role, pin_hash, created_at) VALUES ('B', 'boss', 'h', 1)").run(), /CHECK/);
		const afterFirst = rows(db);
		db.close();

		// 3. Second open: nothing to do, no second backup.
		db = openKioskDb(path);
		assert.equal(backups(dir).length, 1, 'no second backup');
		assert.deepEqual(rows(db), afterFirst);
		assert.deepEqual(
			listStaff(db).map((r) => [r.id, r.role]),
			[[3, 'owner'], [7, 'staff'], [9, 'staff'], [10, 'admin']]
		);
		db.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('a fresh database gets the admin role directly (no backup, no migration)', () => {
	const dir = mkdtempSync(join(tmpdir(), 'staff-new-'));
	try {
		const db = openKioskDb(join(dir, 'kiosk.db'));
		assert.match(staffSql(db), /'owner','admin','staff'/);
		assert.equal(backups(dir).length, 0);
		db.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
