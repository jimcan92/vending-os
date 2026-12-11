# vending-os

Kiosk software for the vmcu vending machine: a mini PC with a touchscreen
replaces the DWIN display. See [docs/PLAN.md](docs/PLAN.md) for the plan and
architecture.

- `daemon/`: vend-daemon (USB link to the controller, SQLite log, WebSocket on
  localhost). See [daemon/README.md](daemon/README.md).
- `src/`: the customer kiosk UI (SvelteKit 3, Svelte 5, Tailwind v4,
  adapter-node). The browser talks only to the SvelteKit server, which bridges
  to the daemon:
  - `GET /api/stream`: Server-Sent Events (`snapshot`, `state`, `event`)
  - `POST /api/vend` `{slot}`
  - `POST /api/sim/bill` `{amount}` (simulator only)
  - `/staff` pages and `/api/staff/*`: staff mode (below)

## Develop

```sh
pnpm install
(cd daemon && pnpm dev)          # daemon with the simulator on ws://127.0.0.1:8765
pnpm dev                         # kiosk UI
```

`VEND_WS_PORT` sets the daemon port for both. With the simulator, a **SIM**
button (bottom left) inserts bills.

## Build and run

```sh
pnpm check && pnpm build
PORT=3003 node build/index.js    # or ./start.sh
```

## Staff mode

Hidden, PIN-protected management pages: **Sales**, **Stock** (read-only),
**Machine**, **Settings** (owners save, staff view) and **Staff** (owners only).

- **Way in (PIN):** on the shop screen, hold the header logo steadily for about
  3 s, let go, then tap the clock within 3 s. A 6-digit PIN pad opens. Nothing
  shows for a hold or a wrong sequence. Not offered while there is credit in the
  machine or a vend is running.
- **Way in (door, pending firmware):** while the controller reports the door
  open, one short tap on the logo opens staff mode without a PIN (the server
  checks the door state with the daemon, audits it as `door`, and the session
  ends when the door closes). The controller does not send `door {open}` events
  yet, so this never triggers today (`kiosk.doorOpen` is always false;
  `POST /api/staff/door` answers `door_closed`).
- Staff mode goes back to the shop after 60 s without a touch (warning at 50 s).
  Sessions: httpOnly, SameSite=Strict cookie; 2 min idle, 30 min maximum.
- 5 wrong PINs lock PIN entry for 5 min (per client and globally), doubling up
  to 1 h. Every attempt is in the audit log (Staff page).

Accounts live in `data/kiosk.db` (`KIOSK_DB`; also sessions, audit log and
settings). There is no default PIN. Create the first owner on the machine:

```sh
node scripts/staff.mjs add --name "Jim" --role owner   # asks for the PIN twice
node scripts/staff.mjs list
node scripts/staff.mjs disable <id>
node scripts/staff.mjs reset-pin <id>
```

`STAFF_REMOTE` (default `0`): staff pages and APIs answer only the kiosk itself
(loopback address, `localhost`/`127.0.0.1` Host, no proxy headers such as
`X-Forwarded-For` or `Cf-Connecting-Ip`); everyone else gets the normal 404
page. `STAFF_REMOTE=1` opens them to other machines and the tunnel. **Dev only**
(this dev server runs with it so the tunnel works); never on a real machine.
Do not set adapter-node's `ADDRESS_HEADER` either.

Settings saved in staff mode (name, location, welcome text, accepted bills,
currency, idle/result seconds, low-stock threshold, ads on/off and order)
override the defaults from `brand.ts`/`config.ts` and reach the customer screen
through the `/api/stream` snapshot (`settings`) and a `settings` event.

## Branding (per client)

Everything client-specific is in `src/lib/brand.ts` (name, location, logo,
palette, accepted bills, currency, welcome text, ads manifest path) plus the
files in `static/brand/` (`logo.webp`, `reef.svg` background) and `static/ads/`.
A new client changes only those. The current brand is Pescadores Seaview
Suites ("Moalboal reef"): portrait first (1080x1920, 800x1280, 600x1024), also
usable in landscape. Headings use the self-hosted Nunito variable font
(`@fontsource-variable/nunito`), so the kiosk works offline.

Ads: put portrait (9:16) images/videos in `static/ads/` and list them in
`static/ads/manifest.json` (`[{src, type: "image"|"video", durationMs?}]`).
Product photos: `static/products/<slot>.webp` (an on-brand placeholder with the
initials is shown when missing). Timings: `src/lib/config.ts`.
