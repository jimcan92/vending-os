// Motor health per slot (kiosk.db `slot_health`; no row = never tested).
// Written by motor tests (motor-tests.ts) and by customer vends (kiosk-brain.ts). A slot whose
// last result is 'fault' is not sold until a test passes. Callers notify the product listeners.
import type { SlotHealth } from '#lib/types.ts';
import { db } from './staff';

interface HealthRow {
	slot: number;
	status: 'ok' | 'fault';
	reason: string | null;
	motor: string | null;
	source: 'test' | 'vend';
	tested_at: number;
	tested_by: number | null;
	by_name: string | null;
}

const toHealth = (r: HealthRow): SlotHealth => ({
	status: r.status,
	reason: r.reason,
	motor: r.motor,
	source: r.source,
	at: r.tested_at,
	by: r.by_name
});

/** Every slot with a result, by slot (staff names joined). */
export function healthMap(): Map<number, SlotHealth> {
	const rows = db()
		.prepare('SELECT h.*, s.name AS by_name FROM slot_health h LEFT JOIN staff s ON s.id = h.tested_by')
		.all() as unknown as HealthRow[];
	return new Map(rows.map((r) => [r.slot, toHealth(r)]));
}

/** Slots marked faulty (not for sale). */
export function faultSlots(): Set<number> {
	const rows = db().prepare("SELECT slot FROM slot_health WHERE status = 'fault'").all() as { slot: number }[];
	return new Set(rows.map((r) => Number(r.slot)));
}

export function isFaulty(slot: number): boolean {
	return !!db().prepare("SELECT 1 FROM slot_health WHERE slot = ? AND status = 'fault'").get(slot);
}

/** Store a slot's latest result. Returns true when its status (ok/fault/untested) changed. */
export function recordHealth(
	slot: number,
	status: 'ok' | 'fault',
	o: { reason?: string | null; motor?: string | null; source: 'test' | 'vend'; staffId?: number | null }
): boolean {
	const d = db();
	const old = d.prepare('SELECT status FROM slot_health WHERE slot = ?').get(slot) as { status: string } | undefined;
	d.prepare(
		`INSERT INTO slot_health (slot, status, reason, motor, source, tested_at, tested_by) VALUES (?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(slot) DO UPDATE SET status = excluded.status, reason = excluded.reason, motor = excluded.motor,
		 source = excluded.source, tested_at = excluded.tested_at, tested_by = excluded.tested_by`
	).run(slot, status, status === 'fault' ? (o.reason ?? null) : null, o.motor ?? null, o.source, Date.now(), o.staffId ?? null);
	return old?.status !== status;
}
