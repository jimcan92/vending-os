# vending-os — Plan

A mini PC replaces the DWIN HMI on the existing **vmcu** custom vending machine
(https://github.com/jimcan92/vmcu, ESP32-S3, **v5 board only**; v4 is retired).
The mini PC is mostly **x86**, but nothing in the stack may assume x86 (ARM must
stay possible: no x86-only binaries, build on the target or per arch).
Goals: use any touchscreen display, show ads while idle, keep bills working, and
leave room for coins and QR (GCash/Maya) later.

"Custom OS" here means a **locked-down Debian kiosk**, not a from-scratch distro.

## What vmcu has today (from the repo)

| Area | Today |
| --- | --- |
| MCU | ESP32-S3 DevKitC, Arduino + FreeRTOS, PlatformIO envs `esp32-s3-devkitc-1` (v4) and `esp32-s3-v5` |
| Machine | 6 × 10 = 60 slots, stock count 0–5 per slot (NVS), spiral motors via 74HC(T)595 matrix, cam feedback H1–H6, IR drop sensor, door switch |
| Bills | TB74 **pulse** acceptor (1 pulse = ₱10). v5 can use **MDB** instead (mode jumper). MDB is off on v4 |
| Display | DWIN DGUS II T5L, DMT10600C070 (7", 1024×600), UART on GPIO41/42 at 115200, `5A A5` frames, keypad entry |
| Vend logic | State machine `IDLE → STARTING → MOTOR_RUN → WAIT_DROP → FINISH / FAULT` lives **inside `src/dwin.cpp`** (3,000 lines). Credit is an atomic in `src/web.cpp`. Credit is kept on a failed vend |
| Checks before a vend | slot range, price > 0, credit ≥ price, motor or slot test not busy, slot available (self-test), stock > 0 |
| Records | `/txns.json` on LittleFS (BILL / VEND lines, rotation, carry totals, test mode) |
| Network | WiFi STA + AP fallback, mDNS `vmcu-NN.local`, OTA, REST API with admin/PIN auth, SvelteKit operator panel served from LittleFS |
| Serial console | Human text commands (`dwin vend`, `test credit`, `name`, …) on the USB serial port, mixed with logs |

On the original v5 layout, GPIO19/20 (native USB D-/D+) carried the drop sensor
and the mode jumper. The drop sensor is not installed and was never read by the
firmware, so the plan is: **move the mode jumper to GPIO2, remove the drop
sensor, and free the native USB** (board rework: disconnect the GPIO19/20 nets).
This is done on the vmcu branch `refactor/vend-core-native-usb`.

## Architecture

```
┌──────────── Mini PC (Debian 13 minimal) ─────────────┐
│  Cage + Chromium --kiosk  →  SvelteKit kiosk UI      │
│        (ads loop when idle, product grid, payment)   │
│                     ▲ WebSocket (localhost)          │
│  vend-daemon (Node/TS) — mirror of state, SQLite log │
│                     ▲ USB CDC (/dev/vmcu)            │
└─────────────────────┼────────────────────────────────┘
        ESP32-S3 native USB (GPIO19/20), one cable, no adapter
              ESP32 (vmcu v5) — credit, vend rules, motors, bills, stock
```

Decisions:

- **The PC plugs into the ESP32's native USB port** (USB CDC). One cable, no
  adapter. The same port is used for flashing. The DWIN UART stays as it is, so
  DWIN keeps working until the host mode replaces it.
- Open point: the native USB port also carries the human serial console today.
  The host protocol either shares it (JSON lines vs. text commands, told apart by
  the first character) or the console moves to UART0. Decide when building the
  host link.
- **The ESP32 stays the authority** for credit, prices, stock and every vend
  check. The PC asks ("select slot 12", "vend"); the ESP32 decides and reports.
  If the PC crashes, credit and motors are still safe.
- **The ESP32 keeps `/txns.json`** as the record of truth. The PC mirrors each
  event into SQLite for the UI, reports and later the remote dashboard.
- The catalog (names, prices, sizes, stock, availability) stays on the ESP32 for
  phase 1. The PC reads it at boot and on change.

## Build order

1. **Firmware refactor (vmcu repo, in progress).** v5 only (v4 code removed);
   mode jumper to GPIO2 and native USB CDC as `Serial`; vend state machine and
   credit moved out of `dwin.cpp`/`web.cpp` into a `vend` module with a listener
   interface and no display code; serial console split into `console.cpp`.
   Test on the bench with the DWIN still attached.
2. **Host protocol + `host_link` module.** Registers on the `vend` listener and
   talks over the native USB port. JSON lines, one object per line, with `seq`,
   and an `ack` for every command.
   - ESP32 → PC events: `hello {fw, board, slots}`, `credit {total, added, source}`,
     `vend_started {slot}`, `vend_ok {slot, amount, txn_id}`,
     `vend_fail {slot, reason}`, `stock {slot, count}`, `door {open}`, `fault {...}`
   - PC → ESP32 commands: `get_catalog`, `get_status`, `select {slot}`,
     `vend {slot}`, `cancel`, `ping`
   - Heartbeat both ways. If the PC goes quiet, the ESP32 inhibits the bill
     acceptor (no one sees the credit) and keeps any credit already taken.
3. **ESP32 simulator** in the daemon (mock mode) that speaks the same protocol,
   so the UI can be built on a laptop without hardware.
4. **vend-daemon:** owns `/dev/vmcu`, keeps a mirror of machine state, logs
   events to SQLite, and serves a WebSocket on localhost for the UI.
5. **Kiosk UI** (this SvelteKit app): attract/ads loop when idle, product grid,
   credit and "press vend" flow, fault and sold-out screens. Ads start as a local
   playlist (mp4/jpg).
6. **OS provisioning script** (bash) that turns a fresh Debian install into the kiosk:
   - auto-login `kiosk` user
   - systemd units for the daemon, the UI and Cage
   - udev rule for a stable `/dev/vmcu` (Espressif USB VID 303a + serial number)
   - no TTY switching and no screen blanking
   - read-only root (overlayfs) and a hardware watchdog
7. **Field test** on the real machine, side by side with a DWIN machine.

## Phase 2

- Coin acceptor
- QR payments (GCash/Maya through a PayMongo or Xendit webhook): the PC confirms
  the payment and sends a `credit` command, so the ESP32 needs an authenticated
  "add credit from host" path.
- Remote dashboard for sales, stock and ads
- Move the operator panel off the ESP32 onto the PC (optional)
- Remote access through Tailscale or cloudflared

## Open questions

- Should the ESP32 keep the DWIN path as a fallback, or drop it once the host
  mode works? (Kept for now: it is the only working display.)
- v4 hardware files (`hardware/vmcu-v4.*`, `releases/vmcu-v4-*.bin`) are still
  in the vmcu repo: delete or archive?
- `vending-os` currently sits inside the `/home/jimcan/dev/projects` git repo.
  It should probably get its own repo.
