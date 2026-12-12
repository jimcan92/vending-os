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

Hidden, PIN-protected management pages: **Sales**, **Products** (owners and
admins edit, staff view), **Stock** (refill, test motor), **Machine** (status,
lights, owner/admin "Clear credit"), **Settings** (owners and admins save, staff
view) and **Staff** (owners and admins).

Roles: **owner** (the business owner, everything), **admin** (runs the machine
day to day: products, prices, settings, and staff-role accounts; cannot create or
change owners or other admins) and **staff** (stock, fill, motor tests; views the
rest). The rules live in `src/lib/roles.ts`. Databases from before the admin role
are migrated on start (a `kiosk.db.bak-<time>` copy is written first).

- **Way in (PIN):** on the shop screen, hold the header logo steadily for about
  3 s, let go, then tap the clock within 3 s. A 6-digit PIN pad opens. Nothing
  shows for a hold or a wrong sequence. Not offered while a vend is running, or
  while there is credit in the machine with the door closed.
- **Door open (shorter gesture):** while the controller reports the door open,
  one short tap on the logo opens the same PIN pad. The PIN is always required;
  the door only shortens the gesture, and closing it does not end the session.
  Credit in the machine does not block it (so an owner can clear a stuck
  credit); a running vend does (a completed gesture then shows "Finish or clear
  the current sale first" for 3 s). Sign-ins with the door open are audited as
  "Signed in … door open". The door comes from `status.door_open` (host
  protocol v2); the SIM panel can open and close it.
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
currency, idle/result seconds, low-stock threshold, ads on/off and order, light
colours and beeps) override the defaults from `brand.ts`/`config.ts` and reach the customer screen
through the `/api/stream` snapshot (`settings`) and a `settings` event.

## Products, stock, lights (host protocol v2)

The controller is an I/O controller (`vmcu/docs/HOST_PROTOCOL.md` v2): it holds
the credit, runs a motor when told and drives the LEDs and buzzer. **The kiosk
owns products.** They live in `kiosk.db` table `products` (one row per slot:
name, size, price, for sale on/off, stock, max stock, photo). On the first run,
with an empty table, it is filled from the daemon's `sample_products`; it is
never overwritten after that.

- A sale: the browser only names the slot; the server looks up the price and
  sends `vend {slot, price}`. Unknown, blank, off-sale and sold-out (stock 0)
  slots are refused on the server. Stock goes down by one on `vend_ok` (or a
  recovered ok vend); a motor fault keeps the stock (and the credit).
- Bills: the server sends `accept {on:true}` while a customer screen is
  connected and something can be sold, and `accept {on:false}` in staff mode,
  with no screen, or with nothing to sell.
- Lights and beeps (Settings → Lights and sound): RGB slow pulse while waiting,
  steady on with credit, fast blink while vending, blink on a motor fault,
  steady in staff mode; status LED on while connected. Beeps on a bill, a sale,
  a fault and a staff sign-in. LED commands are sent only when they change.
- Uploaded photos (Products page, owners): PNG/WebP/JPEG up to 2 MB, checked by
  magic bytes. The page shrinks and re-encodes them to WebP first. Stored in
  `<KIOSK_DB dir>/products/<slot>.<ext>` (not in `static/`) and served by
  `/media/products/<slot>.<ext>`. Without one, the sample picture in
  `static/products/` (below), then the initials, are shown.
- Every product edit, photo, copy, stock change, motor test and credit clear is
  in the audit log with who did it.

## Branding (per client)

Everything client-specific is in `src/lib/brand.ts` (name, location, logo,
palette, accepted bills, currency, welcome text, ads manifest path) plus the
files in `static/brand/` (`logo.webp`, `reef.svg` background) and `static/ads/`.
A new client changes only those. The current brand is Pescadores Seaview
Suites ("Moalboal reef"): portrait first (1080x1920, 800x1280, 600x1024), also
usable in landscape. Headings use the self-hosted Nunito variable font
(`@fontsource-variable/nunito`), so the kiosk works offline.

Ads: put images/videos in `static/ads/` and list them in `static/ads/manifest.json`:
`[{portrait?, landscape?, src?, type: "image"|"video", durationMs?}]`. The attract
screen shows the portrait (9:16) or landscape (16:9) version by the screen's
orientation and switches live on resize; an entry with only one source (or the
older single `src`) fills the screen in the other orientation, cropped from the
centre. The ad's id for staff Settings (enable/order) is `src`, else `portrait`,
else `landscape`. The built-in ads are generated by `node scripts/gen-brand-art.mjs .`
(`<name>.svg` portrait, `<name>-landscape.svg` landscape).
Sample product pictures (used when a slot has no uploaded photo):
`static/products/<slot>.png` (background removed), else `<slot>.webp`; an on-brand placeholder with the initials is shown when neither
exists. Cards show the photo slightly tilted with its top fully visible (the
bottom may run off the tile). The PNGs shipped in `static/products/` are
**placeholders** for the simulator demo: flat illustrations of generic packaging
with the product name in plain text, made by `node scripts/gen-sample-products.mjs .`
(set `PLAYWRIGHT_CORE` and `CHROME` to rasterise). Replace them with real photos
(PNG, background removed, about 600x800) under the same slot number. Timings: `src/lib/config.ts`.
