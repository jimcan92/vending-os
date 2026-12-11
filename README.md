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
