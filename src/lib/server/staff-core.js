// Staff accounts and the kiosk.db schema. Plain JS so scripts/staff.mjs (run with node on
// the machine) and the SvelteKit server share one implementation.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

/** @typedef {'owner' | 'admin' | 'staff'} Role */

export const ROLES = /** @type {const} */ (['owner', 'admin', 'staff']);
/** @typedef {{ id: number, name: string, role: Role, created_at: number, disabled: number }} StaffRow */

export const PIN_LENGTH = 6;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

/** @param {string} path */
export function openKioskDb(path) {
	if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
	const db = new DatabaseSync(path);
	db.exec(`
		PRAGMA journal_mode = WAL;
		PRAGMA synchronous = NORMAL;
		PRAGMA busy_timeout = 3000;
		CREATE TABLE IF NOT EXISTS staff (
			id INTEGER PRIMARY KEY,
			name TEXT NOT NULL,
			role TEXT NOT NULL CHECK (role IN ('owner','admin','staff')),
			pin_hash TEXT NOT NULL,
			created_at INTEGER NOT NULL,
			disabled INTEGER NOT NULL DEFAULT 0
		);
		CREATE TABLE IF NOT EXISTS sessions (
			token_hash TEXT PRIMARY KEY,
			staff_id INTEGER,
			-- Always 'pin' now; 'door' is left in the CHECK only for databases created before (rows are dropped on read).
			kind TEXT NOT NULL CHECK (kind IN ('pin','door')),
			created_at INTEGER NOT NULL,
			last_seen INTEGER NOT NULL,
			expires_at INTEGER NOT NULL
		);
		CREATE TABLE IF NOT EXISTS audit (
			id INTEGER PRIMARY KEY,
			ts INTEGER NOT NULL,
			ip TEXT,
			kind TEXT NOT NULL,
			staff_id INTEGER,
			detail TEXT
		);
		CREATE INDEX IF NOT EXISTS audit_ts ON audit (ts);
		CREATE TABLE IF NOT EXISTS settings (
			key TEXT PRIMARY KEY,
			value TEXT NOT NULL,
			updated_at INTEGER NOT NULL,
			updated_by INTEGER
		);
		CREATE TABLE IF NOT EXISTS lockouts (
			key TEXT PRIMARY KEY,
			fails INTEGER NOT NULL DEFAULT 0,
			level INTEGER NOT NULL DEFAULT 0,
			locked_until INTEGER NOT NULL DEFAULT 0
		);
		-- Protocol v2: the kiosk owns products, prices and stock (the controller only runs motors).
		-- image: file name under <KIOSK_DB dir>/products/ (uploaded photo), or NULL.
		CREATE TABLE IF NOT EXISTS products (
			slot INTEGER PRIMARY KEY CHECK (slot >= 1),
			name TEXT NOT NULL DEFAULT '',
			size TEXT NOT NULL DEFAULT '',
			price INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0),
			enabled INTEGER NOT NULL DEFAULT 1,
			stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
			max_stock INTEGER NOT NULL DEFAULT 5 CHECK (max_stock >= 1),
			image TEXT,
			updated_at INTEGER NOT NULL,
			updated_by INTEGER
		);
		-- Last known motor health per slot (no row = never tested). Written by every motor test
		-- and by customer vends (vend_ok → ok, motor fault → fault). A 'fault' slot is not sold.
		CREATE TABLE IF NOT EXISTS slot_health (
			slot INTEGER PRIMARY KEY CHECK (slot >= 1),
			status TEXT NOT NULL CHECK (status IN ('ok','fault')),
			reason TEXT,
			motor TEXT,
			source TEXT NOT NULL CHECK (source IN ('test','vend')),
			tested_at INTEGER NOT NULL,
			tested_by INTEGER
		);
	`);
	migrateStaffRoles(db, path);
	return db;
}

const OLD_ROLE_CHECK = /CHECK\s*\(\s*role\s+IN\s*\(\s*'owner'\s*,\s*'staff'\s*\)\s*\)/i;
const NEW_ROLE_CHECK = "CHECK (role IN ('owner','admin','staff'))";

/** @param {DatabaseSync} db */
function staffTableSql(db) {
	const row = /** @type {{ sql: string } | undefined} */ (
		db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'staff'").get()
	);
	return row?.sql ?? '';
}

/**
 * Databases created before the admin role have `CHECK (role IN ('owner','staff'))` on staff.
 * SQLite cannot alter a CHECK, so rebuild the table (same columns, ids and PIN hashes) with the
 * new CHECK. Runs once: a migrated table already mentions 'admin'. Backs the file up first.
 * @param {DatabaseSync} db @param {string} path
 */
export function migrateStaffRoles(db, path) {
	const sql = staffTableSql(db);
	if (sql.includes("'admin'")) return false;
	if (!OLD_ROLE_CHECK.test(sql)) {
		console.warn('kiosk.db: staff table has an unexpected role CHECK; not migrated, admin accounts cannot be added.');
		return false;
	}
	if (path !== ':memory:') {
		const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
		const bak = `${path}.bak-${stamp}`;
		db.exec(`VACUUM INTO '${bak.replaceAll("'", "''")}'`);
		console.log(`kiosk.db: backed up to ${bak} before adding the admin role`);
	}
	const fkOn = Number(/** @type {{ foreign_keys: number }} */ (db.prepare('PRAGMA foreign_keys').get()).foreign_keys) === 1;
	db.exec('PRAGMA foreign_keys = OFF');
	try {
		db.exec('BEGIN IMMEDIATE');
		try {
			// Another process may have migrated while we waited for the write lock.
			const cur = staffTableSql(db);
			if (!cur.includes("'admin'")) {
				const extras = /** @type {{ sql: string }[]} */ (
					/** @type {unknown} */ (
						db
							.prepare("SELECT sql FROM sqlite_master WHERE tbl_name = 'staff' AND type IN ('index','trigger') AND sql IS NOT NULL")
							.all()
					)
				);
				const cols = /** @type {{ name: string }[]} */ (/** @type {unknown} */ (db.prepare('PRAGMA table_info(staff)').all()))
					.map((c) => `"${c.name.replaceAll('"', '""')}"`)
					.join(', ');
				const create = cur
					.replace(OLD_ROLE_CHECK, NEW_ROLE_CHECK)
					.replace(/^CREATE TABLE\s+(IF NOT EXISTS\s+)?("staff"|staff)/i, 'CREATE TABLE staff_new');
				db.exec('DROP TABLE IF EXISTS staff_new');
				db.exec(create);
				db.exec(`INSERT INTO staff_new (${cols}) SELECT ${cols} FROM staff`);
				db.exec('DROP TABLE staff');
				db.exec('ALTER TABLE staff_new RENAME TO staff');
				for (const e of extras) db.exec(e.sql);
				const bad = db.prepare('PRAGMA foreign_key_check').all();
				if (bad.length) throw new Error(`foreign_key_check failed after staff migration: ${JSON.stringify(bad)}`);
			}
			db.exec('COMMIT');
		} catch (e) {
			db.exec('ROLLBACK');
			throw e;
		}
	} finally {
		if (fkOn) db.exec('PRAGMA foreign_keys = ON');
	}
	console.log('kiosk.db: staff table now allows the admin role');
	return true;
}

/** @param {unknown} pin */
export function validPin(pin) {
	return typeof pin === 'string' && new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin);
}

/** @param {unknown} name */
export function validName(name) {
	return typeof name === 'string' && name.trim().length >= 1 && name.trim().length <= 40 && !/[\u0000-\u001f]/.test(name);
}

/**
 * @param {string} pin
 * @param {Buffer} salt
 * @returns {Promise<Buffer>}
 */
function scrypt(pin, salt) {
	return new Promise((resolve, reject) =>
		scryptCb(pin, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }, (err, key) =>
			err ? reject(err) : resolve(key)
		)
	);
}

/** "scrypt$N$r$p$salt$hash" (base64). @param {string} pin */
export async function hashPin(pin) {
	const salt = randomBytes(16);
	const key = await scrypt(pin, salt);
	return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

/** @param {string} pin @param {string} stored */
export async function verifyPin(pin, stored) {
	const parts = stored.split('$');
	if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
	const [, n, r, p, saltB64, hashB64] = parts;
	const expected = Buffer.from(hashB64, 'base64');
	const key = await new Promise((resolve, reject) =>
		scryptCb(pin, Buffer.from(saltB64, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p) }, (err, k) =>
			err ? reject(err) : resolve(k)
		)
	);
	return expected.length === /** @type {Buffer} */ (key).length && timingSafeEqual(expected, /** @type {Buffer} */ (key));
}

/** @param {DatabaseSync} db @returns {StaffRow[]} */
export function listStaff(db) {
	return /** @type {StaffRow[]} */ (
		/** @type {unknown} */ (db.prepare('SELECT id, name, role, created_at, disabled FROM staff ORDER BY id').all())
	);
}

/** @param {DatabaseSync} db */
export function activeStaffCount(db) {
	const row = /** @type {{ n: number }} */ (db.prepare('SELECT COUNT(*) AS n FROM staff WHERE disabled = 0').get());
	return Number(row.n);
}

/**
 * Active staff whose PIN matches. Checks every active account (no early exit), so the time
 * taken does not depend on which account matched.
 * @param {DatabaseSync} db @param {string} pin @param {number | null} [exceptId]
 * @returns {Promise<StaffRow | null>}
 */
export async function findByPin(db, pin, exceptId = null) {
	const rows = /** @type {(StaffRow & { pin_hash: string })[]} */ (
		/** @type {unknown} */ (db.prepare('SELECT * FROM staff WHERE disabled = 0 ORDER BY id').all())
	);
	/** @type {StaffRow | null} */
	let found = null;
	for (const row of rows) {
		const ok = await verifyPin(pin, row.pin_hash);
		if (ok && row.id !== exceptId && !found) {
			found = { id: row.id, name: row.name, role: row.role, created_at: row.created_at, disabled: row.disabled };
		}
	}
	return found;
}

export class StaffError extends Error {
	/** @param {string} code @param {string} message */
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

/**
 * @param {DatabaseSync} db
 * @param {{ name: string, role: Role, pin: string }} input
 * @returns {Promise<number>} new id
 */
export async function addStaff(db, { name, role, pin }) {
	if (!validName(name)) throw new StaffError('bad_name', 'Name: 1–40 characters.');
	if (!ROLES.includes(role)) throw new StaffError('bad_role', 'Role must be owner, admin or staff.');
	if (!validPin(pin)) throw new StaffError('bad_pin', `PIN must be ${PIN_LENGTH} digits.`);
	if (await findByPin(db, pin)) throw new StaffError('pin_taken', 'That PIN is already used. Pick another.');
	const hash = await hashPin(pin);
	const r = db.prepare('INSERT INTO staff (name, role, pin_hash, created_at) VALUES (?, ?, ?, ?)').run(name.trim(), role, hash, Date.now());
	return Number(r.lastInsertRowid);
}

/** @param {DatabaseSync} db @param {number} id @param {string} pin */
export async function resetPin(db, id, pin) {
	if (!validPin(pin)) throw new StaffError('bad_pin', `PIN must be ${PIN_LENGTH} digits.`);
	const row = db.prepare('SELECT id FROM staff WHERE id = ?').get(id);
	if (!row) throw new StaffError('not_found', 'No such staff account.');
	if (await findByPin(db, pin, id)) throw new StaffError('pin_taken', 'That PIN is already used. Pick another.');
	db.prepare('UPDATE staff SET pin_hash = ? WHERE id = ?').run(await hashPin(pin), id);
	db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(id);
}

/** @param {DatabaseSync} db @param {number} id */
export function disableStaff(db, id) {
	const row = /** @type {{ role: Role, disabled: number } | undefined} */ (
		db.prepare('SELECT role, disabled FROM staff WHERE id = ?').get(id)
	);
	if (!row) throw new StaffError('not_found', 'No such staff account.');
	if (row.disabled) return;
	if (row.role === 'owner') {
		const n = /** @type {{ n: number }} */ (
			db.prepare("SELECT COUNT(*) AS n FROM staff WHERE role = 'owner' AND disabled = 0").get()
		);
		if (Number(n.n) <= 1) throw new StaffError('last_owner', 'Cannot disable the last active owner.');
	}
	db.prepare('UPDATE staff SET disabled = 1 WHERE id = ?').run(id);
	db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(id);
}

/**
 * Re-enable a disabled account with a new PIN (its old PIN may have been given to someone else
 * while it was disabled, since only active accounts are checked for a taken PIN).
 * @param {DatabaseSync} db @param {number} id @param {string} pin
 */
export async function enableStaff(db, id, pin) {
	if (!validPin(pin)) throw new StaffError('bad_pin', `PIN must be ${PIN_LENGTH} digits.`);
	const row = db.prepare('SELECT id FROM staff WHERE id = ?').get(id);
	if (!row) throw new StaffError('not_found', 'No such staff account.');
	if (await findByPin(db, pin, id)) throw new StaffError('pin_taken', 'That PIN is already used. Pick another.');
	db.prepare('UPDATE staff SET pin_hash = ?, disabled = 0 WHERE id = ?').run(await hashPin(pin), id);
	db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(id);
}

/** @param {DatabaseSync} db @param {number} id @returns {{ id: number, role: Role, disabled: number } | null} */
export function getStaff(db, id) {
	const row = db.prepare('SELECT id, role, disabled FROM staff WHERE id = ?').get(id);
	return row ? /** @type {{ id: number, role: Role, disabled: number }} */ (/** @type {unknown} */ (row)) : null;
}

/**
 * @param {DatabaseSync} db
 * @param {{ ip?: string | null, kind: string, staffId?: number | null, detail?: string | null }} e
 */
export function audit(db, { ip = null, kind, staffId = null, detail = null }) {
	db.prepare('INSERT INTO audit (ts, ip, kind, staff_id, detail) VALUES (?, ?, ?, ?, ?)').run(Date.now(), ip, kind, staffId, detail);
	// Keep the audit log bounded.
	db.prepare('DELETE FROM audit WHERE id <= (SELECT MAX(id) FROM audit) - 20000').run();
}
