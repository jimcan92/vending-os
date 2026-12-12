// Staff mode on the server: access gate, PIN login with lockout, sessions, audit, settings.
import { createHash, randomBytes } from 'node:crypto';
import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { KIOSK_DB, STAFF_REMOTE } from '$app/env/private';
import {
	defaultSettings,
	SETTINGS_GROUPS,
	validateGroup,
	type KioskSettings,
	type SettingsGroup
} from '#lib/settings.ts';
import { activeStaffCount, audit, findByPin, openKioskDb, type Role } from './staff-core.js';

export const SESSION_COOKIE = 'kiosk_staff';
export const SESSION_IDLE_MS = 2 * 60_000;
export const SESSION_MAX_MS = 30 * 60_000;
const MAX_FAILS = 5;
const LOCK_BASE_MS = 5 * 60_000;
const LOCK_MAX_MS = 60 * 60_000;

export interface StaffSession {
	staffId: number | null;
	name: string;
	role: Role;
}

type Db = ReturnType<typeof openKioskDb>;
const g = globalThis as typeof globalThis & { __kioskDb?: Db };

export function db(): Db {
	return (g.__kioskDb ??= openKioskDb(KIOSK_DB));
}

// ---------- access gate ----------

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
/** Headers a reverse proxy / tunnel adds (cloudflared sets cf-connecting-ip and x-forwarded-for). */
const PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip', 'cf-ray', 'x-forwarded-host'];

/**
 * True when the request comes from the kiosk itself: loopback socket address, a localhost Host
 * header and no proxy headers. A local tunnel (cloudflared) also connects from loopback, which
 * is why the Host and proxy headers are checked too.
 */
export function isKioskRequest(event: RequestEvent): boolean {
	let addr: string;
	try {
		addr = event.getClientAddress();
	} catch {
		return false;
	}
	if (!LOOPBACK.has(addr)) return false;
	if (!LOCAL_HOSTS.has(event.url.hostname)) return false;
	// event.url may come from the ORIGIN env; check the Host the request really carried too.
	const host = event.request.headers.get('host');
	if (host !== null && !LOCAL_HOSTS.has(hostnameOf(host))) return false;
	return !PROXY_HEADERS.some((h) => event.request.headers.has(h));
}

function hostnameOf(host: string): string {
	try {
		return new URL(`http://${host}`).hostname;
	} catch {
		return '';
	}
}

export function staffAllowed(event: RequestEvent): boolean {
	return STAFF_REMOTE || isKioskRequest(event);
}

export function clientIp(event: RequestEvent): string {
	try {
		return event.getClientAddress();
	} catch {
		return 'unknown';
	}
}

// ---------- lockout ----------

type LockRow = { key: string; fails: number; level: number; locked_until: number };

function lockRow(key: string): LockRow {
	return (
		(db().prepare('SELECT * FROM lockouts WHERE key = ?').get(key) as LockRow | undefined) ?? {
			key,
			fails: 0,
			level: 0,
			locked_until: 0
		}
	);
}

function saveLock(r: LockRow): void {
	db()
		.prepare(
			'INSERT INTO lockouts (key, fails, level, locked_until) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET fails = excluded.fails, level = excluded.level, locked_until = excluded.locked_until'
		)
		.run(r.key, r.fails, r.level, r.locked_until);
}

const lockKeys = (ip: string) => [`ip:${ip}`, 'global'];

export function isLocked(ip: string, now = Date.now()): boolean {
	return lockKeys(ip).some((k) => lockRow(k).locked_until > now);
}

function recordFailure(ip: string, now = Date.now()): void {
	for (const key of lockKeys(ip)) {
		const r = lockRow(key);
		r.fails += 1;
		if (r.fails >= MAX_FAILS) {
			r.locked_until = now + Math.min(LOCK_BASE_MS * 2 ** r.level, LOCK_MAX_MS);
			r.level += 1;
			r.fails = 0;
		}
		saveLock(r);
	}
}

function recordSuccess(ip: string): void {
	for (const key of lockKeys(ip)) saveLock({ key, fails: 0, level: 0, locked_until: 0 });
}

// ---------- sessions ----------

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

function createSession(cookies: Cookies, secure: boolean, staffId: number): void {
	const token = randomBytes(32).toString('base64url');
	const now = Date.now();
	db()
		.prepare('INSERT INTO sessions (token_hash, staff_id, kind, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
		.run(sha(token), staffId, 'pin', now, now, now + SESSION_MAX_MS);
	db().prepare('DELETE FROM sessions WHERE expires_at < ? OR last_seen < ?').run(now, now - SESSION_IDLE_MS);
	cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'strict',
		secure,
		maxAge: SESSION_MAX_MS / 1000
	});
}

/** Look up (and refresh) the session of this request. Expired sessions are deleted. */
export function readSession(event: RequestEvent): StaffSession | null {
	const token = event.cookies.get(SESSION_COOKIE);
	if (!token || token.length > 100) return null;
	const h = sha(token);
	const now = Date.now();
	const row = db().prepare('SELECT * FROM sessions WHERE token_hash = ?').get(h) as
		| { staff_id: number | null; kind: 'pin' | 'door'; last_seen: number; expires_at: number }
		| undefined;
	if (!row) return null;
	const drop = () => {
		db().prepare('DELETE FROM sessions WHERE token_hash = ?').run(h);
		return null;
	};
	if (row.expires_at <= now || row.last_seen + SESSION_IDLE_MS <= now) return drop();
	// Every session is a PIN session of a real account (old PIN-less 'door' rows are dropped).
	if (row.kind !== 'pin' || row.staff_id === null) return drop();
	const s = db().prepare('SELECT name, role, disabled FROM staff WHERE id = ?').get(row.staff_id) as
		| { name: string; role: Role; disabled: number }
		| undefined;
	if (!s || s.disabled) return drop();
	const session: StaffSession = { staffId: row.staff_id, name: s.name, role: s.role };
	db().prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?').run(now, h);
	return session;
}

/** A staff member is signed in right now (a live PIN session): staff mode is open. */
export function staffModeActive(now = Date.now()): boolean {
	const r = db()
		.prepare("SELECT COUNT(*) AS n FROM sessions WHERE kind = 'pin' AND staff_id IS NOT NULL AND expires_at > ? AND last_seen > ?")
		.get(now, now - SESSION_IDLE_MS) as { n: number };
	return Number(r.n) > 0;
}

export function endSession(event: RequestEvent): void {
	const token = event.cookies.get(SESSION_COOKIE);
	if (token) db().prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
	event.cookies.delete(SESSION_COOKIE, { path: '/' });
}

export function hasStaff(): boolean {
	return activeStaffCount(db()) > 0;
}

export type LoginResult = { ok: true } | { ok: false; err: 'locked' | 'wrong_pin' | 'bad_pin' | 'no_staff' };

/** `doorOpen` only labels the audit entry (the door shortens the gesture; the PIN is always required). */
export async function pinLogin(event: RequestEvent, pin: unknown, doorOpen = false): Promise<LoginResult> {
	const ip = clientIp(event);
	if (isLocked(ip)) {
		audit(db(), { ip, kind: 'login_locked' });
		return { ok: false, err: 'locked' };
	}
	if (!hasStaff()) return { ok: false, err: 'no_staff' };
	// Malformed PINs count as wrong ones, so they cannot be used to probe for free.
	const staff = typeof pin === 'string' && /^\d{6}$/.test(pin) ? await findByPin(db(), pin) : null;
	if (!staff) {
		recordFailure(ip);
		audit(db(), { ip, kind: 'login_fail' });
		return { ok: false, err: 'wrong_pin' };
	}
	recordSuccess(ip);
	audit(db(), { ip, kind: 'login_ok', staffId: staff.id, detail: doorOpen ? 'door open' : null });
	createSession(event.cookies, event.url.protocol === 'https:', staff.id);
	return { ok: true };
}


export function auditEvent(event: RequestEvent, kind: string, detail: string | null = null): void {
	audit(db(), { ip: clientIp(event), kind, staffId: event.locals.staff?.staffId ?? null, detail });
}

export function recentAudit(limit = 100) {
	return db()
		.prepare(
			'SELECT a.id, a.ts, a.ip, a.kind, a.staff_id, a.detail, s.name AS staff_name FROM audit a LEFT JOIN staff s ON s.id = a.staff_id ORDER BY a.id DESC LIMIT ?'
		)
		.all(limit) as {
		id: number;
		ts: number;
		ip: string | null;
		kind: string;
		staff_id: number | null;
		detail: string | null;
		staff_name: string | null;
	}[];
}

// ---------- settings ----------

type SettingsListener = (s: KioskSettings) => void;
const gs = globalThis as typeof globalThis & { __settingsListeners?: Set<SettingsListener> };
const listeners = (gs.__settingsListeners ??= new Set());

export function onSettings(fn: SettingsListener): () => void {
	listeners.add(fn);
	return () => listeners.delete(fn);
}

/** Stored groups over the brand.ts/config.ts defaults. A broken stored group falls back. */
export function getSettings(): KioskSettings {
	const s = defaultSettings();
	const rows = db().prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
	for (const r of rows) {
		if (!SETTINGS_GROUPS.includes(r.key as SettingsGroup)) continue;
		try {
			(s as unknown as Record<string, unknown>)[r.key] = validateGroup(r.key as SettingsGroup, JSON.parse(r.value));
		} catch {
			/* keep default */
		}
	}
	return s;
}

/** Validate and store all groups (throws SettingsError), then notify the customer screens. */
export function saveSettings(input: unknown, staffId: number | null): KioskSettings {
	if (!input || typeof input !== 'object') throw new TypeError('bad settings');
	const values = SETTINGS_GROUPS.map((gname) => [gname, validateGroup(gname, (input as Record<string, unknown>)[gname])] as const);
	const now = Date.now();
	const stmt = db().prepare(
		'INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by'
	);
	for (const [k, v] of values) stmt.run(k, JSON.stringify(v), now, staffId);
	const s = getSettings();
	for (const fn of listeners) {
		try {
			fn(s);
		} catch (e) {
			console.error('[settings] listener error:', (e as Error).message);
		}
	}
	return s;
}
