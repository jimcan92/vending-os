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
| Display (v1) | DWIN DGUS II T5L, DMT10600C070 (7", 1024×600), UART on GPIO41/42 at 115200, `5A A5` frames, keypad entry |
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
│   products, prices, stock, sales, staff, ads, LEDs   │
│                     ▲ WebSocket (localhost)          │
│  vend-daemon (Node/TS) — link, SQLite log            │
│                     ▲ USB CDC (/dev/vmcu)            │
└─────────────────────┼────────────────────────────────┘
        ESP32-S3 native USB (GPIO19/20), one cable, no adapter
     ESP32 (vmcu v5.1) — I/O only: credit, bills, motors,
                         LEDs, buzzer, door, WiFi OTA
```

Decisions (2026-12-11, protocol v2 — see `vmcu/docs/HOST_PROTOCOL.md`):

- **The mini PC is the only brain.** It owns products (name, size, price,
  photo, slot), stock, availability, sales, staff, settings, and decides what
  the LEDs and buzzer do.
- **The ESP32 is an I/O controller.** It runs a motor when told
  (`vend {slot, price}`), counts bills, holds the credit, drives the LEDs and
  buzzer, and reports the door, bills, credit and motor results. It knows
  nothing about products.
- **The ESP32 still guards the money:** it never vends without enough credit,
  deducts only on a successful vend, keeps credit on a motor fault, and saves
  credit to flash so a PC crash or power cut never loses it.
- **No DWIN UI, no catalog, no web operator panel in the firmware.** The DWIN
  connector stays on the v5.1 board, unused (future board revisions may drop
  it). WiFi stays only for OTA firmware updates.
- The acceptor takes bills only while the PC is attached and has asked for it,
  so no one inserts a bill when there is no screen to show the credit.
- The PC plugs into the ESP32's native USB port (USB CDC); the boot log and the
  text console share it with the protocol (`~` frames).

## Build order

1. ~~Firmware refactor~~ (done, vmcu `refactor/vend-core-native-usb`): v5.1
   only, mode jumper on GPIO2, native USB CDC, `vend` module, console module.
2. ~~Host protocol v1 + `host_link`~~ (done, same branch).
3. ~~ESP32 simulator, vend-daemon, kiosk UI, staff mode~~ (done, protocol v1).
4. **Protocol v2: I/O controller** (vmcu branch `feat/io-controller`):
   remove DWIN UI, catalog, stock and web panel; `vend {slot, price}`,
   `test_motor`, `accept`, `led`, `buzz`, `clear_credit`, `door`/`bill`/
   `accepting` events, credit saved in NVS, offline light, WiFi OTA only.
5. **Daemon + simulator on v2.**
6. **Kiosk on v2:** products database and Products page (name, size, price,
   photo, slot), stock and refill, test motor, LED and buzzer cues, staff
   "clear credit".
7. **OS provisioning script** (bash) that turns a fresh Debian install into the kiosk:
   - auto-login `kiosk` user
   - systemd units for the daemon, the UI and Cage
   - udev rule for a stable `/dev/vmcu` (Espressif USB VID 303a + serial number)
   - no TTY switching and no screen blanking
   - read-only root (overlayfs) and a hardware watchdog
   - firmware flashing over USB from the PC
8. **Field test** on the real machine.

## Phase 2

- Coin acceptor
- QR payments (GCash/Maya through a PayMongo or Xendit webhook): the PC confirms
  the payment and sends a `credit` command, so the ESP32 needs an authenticated
  "add credit from host" path.
- Remote dashboard for sales, stock and ads
- Remote access through Tailscale or cloudflared

## Open questions

- Should the controller beep by itself on a bill if the PC is slow? (Draft: no.)
- Should a normal vend be allowed with the door open? (Draft: no; staff use
  `test_motor`.)
- Moving a machine from v1 firmware: products are entered again on the PC (v2
  has no catalog to import).
