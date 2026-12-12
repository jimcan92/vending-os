#!/usr/bin/env node
// Staff accounts for the kiosk (run on the machine, from the repo root).
//
//   node scripts/staff.mjs add --name "Jim" --role owner     prompts for the PIN twice (no echo)
//                                    (roles: owner = everything, admin = runs the machine, staff)
//   node scripts/staff.mjs list
//   node scripts/staff.mjs disable <id>
//   node scripts/staff.mjs reset-pin <id>                      prompts for the new PIN twice
//
// The database is KIOSK_DB (default ./data/kiosk.db), or --db <path>.
// --pin-stdin reads the PIN from one line of stdin instead of prompting (for automated tests only).
import { createInterface } from 'node:readline';
import { addStaff, audit, disableStaff, listStaff, openKioskDb, resetPin, ROLES, StaffError, validPin } from '../src/lib/server/staff-core.js';

function usage(code = 1) {
	console.error(`usage:
  node scripts/staff.mjs add --name "<name>" --role owner|admin|staff [--pin-stdin]
  node scripts/staff.mjs list
  node scripts/staff.mjs disable <id>
  node scripts/staff.mjs reset-pin <id> [--pin-stdin]
options: --db <path> (default $KIOSK_DB or ./data/kiosk.db)`);
	process.exit(code);
}

const args = process.argv.slice(2);
const flags = new Map();
const positional = [];
for (let i = 0; i < args.length; i++) {
	const a = args[i];
	if (a === '--pin-stdin' || a === '-h' || a === '--help') flags.set(a, true);
	else if (a.startsWith('--')) {
		if (i + 1 >= args.length) usage();
		flags.set(a, args[++i]);
	} else positional.push(a);
}
if (flags.has('-h') || flags.has('--help')) usage(0);

/** Read one hidden line from the terminal. */
function askHidden(prompt) {
	return new Promise((resolve, reject) => {
		const stdin = process.stdin;
		if (!stdin.isTTY) return reject(new Error('no terminal to ask for the PIN (use --pin-stdin in tests)'));
		process.stdout.write(prompt);
		stdin.setRawMode(true);
		stdin.resume();
		stdin.setEncoding('utf8');
		let value = '';
		const onData = (chunk) => {
			for (const ch of chunk) {
				if (ch === '\r' || ch === '\n') {
					stdin.setRawMode(false);
					stdin.pause();
					stdin.off('data', onData);
					process.stdout.write('\n');
					return resolve(value);
				}
				if (ch === '\u0003') {
					stdin.setRawMode(false);
					process.stdout.write('\n');
					process.exit(130);
				}
				if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
				else value += ch;
			}
		};
		stdin.on('data', onData);
	});
}

function readStdinLine() {
	return new Promise((resolve) => {
		const rl = createInterface({ input: process.stdin });
		rl.once('line', (line) => {
			resolve(line.trim()); // before close(): close() emits 'close' synchronously
			rl.close();
		});
		rl.once('close', () => resolve(''));
	});
}

async function getPin() {
	if (flags.has('--pin-stdin')) {
		const pin = await readStdinLine();
		if (!validPin(pin)) throw new StaffError('bad_pin', 'PIN must be 6 digits.');
		return pin;
	}
	for (;;) {
		const a = await askHidden('PIN (6 digits): ');
		if (!validPin(a)) {
			console.error('PIN must be exactly 6 digits.');
			continue;
		}
		const b = await askHidden('PIN again: ');
		if (a === b) return a;
		console.error('PINs did not match. Try again.');
	}
}

const dbPath = flags.get('--db') ?? process.env.KIOSK_DB ?? './data/kiosk.db';
const cmd = positional[0];
if (!cmd) usage();

const db = openKioskDb(dbPath);
try {
	if (cmd === 'add') {
		const name = flags.get('--name');
		const role = flags.get('--role');
		if (typeof name !== 'string' || !ROLES.includes(role)) usage();
		const pin = await getPin();
		const id = await addStaff(db, { name, role, pin });
		audit(db, { ip: 'cli', kind: 'staff_added', detail: `#${id} ${name.trim()} (${role})` });
		console.log(`added #${id} ${name.trim()} (${role}) to ${dbPath}`);
	} else if (cmd === 'list') {
		const rows = listStaff(db);
		if (rows.length === 0) console.log(`no staff accounts in ${dbPath}`);
		for (const r of rows) {
			console.log(`#${r.id}\t${r.role}\t${r.disabled ? 'disabled' : 'active'}\t${new Date(r.created_at).toISOString().slice(0, 10)}\t${r.name}`);
		}
	} else if (cmd === 'disable' || cmd === 'reset-pin') {
		const id = Number(positional[1]);
		if (!Number.isInteger(id)) usage();
		if (cmd === 'disable') {
			disableStaff(db, id);
			audit(db, { ip: 'cli', kind: 'staff_disabled', detail: `#${id}` });
			console.log(`disabled #${id}`);
		} else {
			const pin = await getPin();
			await resetPin(db, id, pin);
			audit(db, { ip: 'cli', kind: 'pin_reset', detail: `#${id}` });
			console.log(`PIN changed for #${id}`);
		}
	} else {
		usage();
	}
} catch (e) {
	console.error(e instanceof StaffError ? e.message : e);
	process.exitCode = 1;
} finally {
	db.close();
}
