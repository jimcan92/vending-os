// Staff motor tests: one slot (editor, Motors grid) or a sequential run over a row / every slot,
// done here on the server so it keeps going while pages re-render. One test or run at a time;
// customer vends are refused while one is going (see /api/vend).
//
// Each test: run the motor (brain.testMotor), then
//   passed                       → slot_health ok, and stock − 1 if the slot had stock (an item dropped)
//   motor fault (not cancelled)  → slot_health fault with the firmware's reason text; stock unchanged
//   start_failed                 → fault "MOTOR COULD NOT START"
//   anything else (busy, timeout, not connected, cancelled) → no health change
// and one audit line (`motor_test`). A run also audits its start and end (`motor_test_run`).
import { daemon } from './daemon';
import { brain } from './kiosk-brain';
import { decrementStock, getProduct, notifyProducts, slotLabel } from './products';
import { recordHealth } from './slot-health';
import { db, staffModeActive } from './staff';
import { audit } from './staff-core.js';
import { isMotorFault, motorText } from '#lib/motor.ts';
import type { MotorJob, MotorTestResult } from '#lib/types.ts';

export interface Tester {
	staffId: number | null;
	name: string;
	ip: string | null;
}

/** How long to wait for the controller to be idle again (fault hold) before the next motor. */
const IDLE_WAIT_MS = 10_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class MotorTests {
	/** Slot of a single test in flight, or null. */
	testing: number | null = null;
	job: MotorJob | null = null;
	private stopWanted = false;
	private seq = 0;

	get running(): boolean {
		return this.testing !== null || this.job?.state === 'running' || this.job?.state === 'stopping';
	}

	/** One test from a staff page. Refused while another test or a run is going. */
	async testSingle(slot: number, who: Tester): Promise<MotorTestResult> {
		if (this.job && (this.job.state === 'running' || this.job.state === 'stopping')) return { ok: false, slot, err: 'job_running' };
		if (this.testing !== null) return { ok: false, slot, err: 'busy' };
		this.testing = slot;
		try {
			return await this.testOne(slot, who, null);
		} finally {
			this.testing = null;
		}
	}

	private async testOne(slot: number, who: Tester, run: MotorJob | null): Promise<MotorTestResult> {
		const res = await brain().testMotor(slot);
		const machine = daemon().controllerState?.machine ?? null;
		const out: MotorTestResult = { ok: res.ok, slot, ...(res.err ? { err: res.err } : {}), ...(res.motor ? { motor: res.motor } : {}) };
		let changed = false;
		if (res.ok) {
			changed = recordHealth(slot, 'ok', { motor: res.motor ?? 'ok', source: 'test', staffId: who.staffId });
			const before = getProduct(slot)?.stock ?? 0;
			if (before > 0 && decrementStock(slot)) out.stock = [before, before - 1];
		} else if ((res.err === 'motor_fault' && isMotorFault(res.motor)) || res.err === 'start_failed') {
			const motor = res.err === 'start_failed' ? 'start_failed' : (res.motor ?? null);
			out.reason = motorText(motor);
			changed = recordHealth(slot, 'fault', { reason: out.reason, motor, source: 'test', staffId: who.staffId });
		}
		// A status change alters what the shop may sell (stock changes notify on their own).
		if (changed) notifyProducts();

		const what = res.ok
			? `ok${out.stock ? `, stock ${out.stock[0]} → ${out.stock[1]}` : ''}`
			: out.reason
				? `fault ${out.reason}${res.motor ? ` (${res.motor})` : ''}`
				: `not run (${res.err}${res.motor ? `, ${res.motor}` : ''})`;
		const tag = run ? ` [test ${run.scope === 'all' ? 'all' : `row ${String.fromCharCode(64 + (run.row ?? 0))}`} #${run.id}]` : '';
		audit(db(), { ip: who.ip, kind: 'motor_test', staffId: who.staffId, detail: `${slotLabel(slot, machine)} (slot ${slot}): ${what}${tag}` });
		return out;
	}

	/** Start a run over `slots` (in order). Returns the job, or an error code. */
	start(scope: 'all' | 'row', row: number | null, slots: number[], who: Tester): { job: MotorJob } | { err: string } {
		if (this.running) return { err: this.testing !== null ? 'busy' : 'job_running' };
		if (!daemon().isConnected) return { err: 'not_connected' };
		if (slots.length === 0) return { err: 'no_slots' };
		const job: MotorJob = {
			id: ++this.seq,
			scope,
			row,
			total: slots.length,
			done: 0,
			current: null,
			state: 'running',
			endReason: null,
			ok: 0,
			faults: 0,
			skipped: 0,
			faultSlots: [],
			startedBy: who.name,
			startedAt: Date.now(),
			finishedAt: null
		};
		this.job = job;
		this.stopWanted = false;
		const label = scope === 'all' ? 'all slots' : `row ${String.fromCharCode(64 + (row ?? 0))}`;
		audit(db(), { ip: who.ip, kind: 'motor_test_run', staffId: who.staffId, detail: `#${job.id} start: ${label}, ${slots.length} motors` });
		void this.loop(job, slots, who, label);
		return { job };
	}

	/** Stop the run after the motor that is turning now. */
	stop(): boolean {
		if (!this.job || this.job.state !== 'running') return false;
		this.stopWanted = true;
		this.job.state = 'stopping';
		return true;
	}

	private async loop(job: MotorJob, slots: number[], who: Tester, label: string): Promise<void> {
		try {
			for (const slot of slots) {
				if (this.stopWanted) {
					job.endReason = 'stop';
					break;
				}
				// Staff mode ended (signed out / idle): the screen is the shop again, stop testing.
				if (!staffModeActive()) {
					job.endReason = 'staff_left';
					break;
				}
				// Shown as "Testing <slot> · done+1 of total" from here on (also while waiting).
				job.current = slot;
				if (!(await this.waitIdle())) {
					job.endReason = 'not_connected';
					break;
				}
				const r = await this.testOne(slot, who, job);
				job.done++;
				if (r.ok) job.ok++;
				else if (r.reason) {
					job.faults++;
					job.faultSlots.push(slot);
				} else job.skipped++;
				if (r.err === 'not_connected') {
					job.endReason = 'not_connected';
					break;
				}
			}
		} catch (e) {
			console.error('[motors] test run failed:', (e as Error).message);
			job.endReason = 'error';
		} finally {
			job.current = null;
			job.state = job.endReason ? 'stopped' : 'done';
			job.finishedAt = Date.now();
			this.stopWanted = false;
			audit(db(), {
				ip: who.ip,
				kind: 'motor_test_run',
				staffId: who.staffId,
				detail: `#${job.id} ${job.state}${job.endReason ? ` (${job.endReason})` : ''}: ${label}, ${job.done}/${job.total} run, ${job.ok} ok, ${job.faults} faults, ${job.skipped} not run`
			});
		}
	}

	/** Wait until the controller is idle (after a fault hold). False if the link is down. */
	private async waitIdle(): Promise<boolean> {
		const d = daemon();
		const end = Date.now() + IDLE_WAIT_MS;
		while (Date.now() < end) {
			if (!d.isConnected) return false;
			const st = d.controllerState?.status?.state;
			if (!st || st === 'idle') return true;
			await sleep(100);
		}
		// Still busy: try anyway; the test then reports `busy` and counts as not run.
		return d.isConnected;
	}
}

const g = globalThis as typeof globalThis & { __motorTests?: MotorTests };

export function motorTests(): MotorTests {
	return (g.__motorTests ??= new MotorTests());
}
