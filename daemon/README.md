# vend-daemon

Runs on the vending machine's mini PC (x86 or ARM). It owns the USB serial link
to the vmcu ESP32-S3 controller, speaks the host protocol
(`vmcu/docs/HOST_PROTOCOL.md`, **v2**), keeps a mirror of the machine state, logs
traffic and sales to SQLite and serves a WebSocket on localhost for the kiosk server.

In v2 the controller is an I/O controller: it owns the credit (saved in its flash),
the bill acceptor, motors, LEDs, buzzer and door switch, and knows nothing about
products. **The kiosk owns products, prices, stock and sold-out**; a vend is
"take `price` from the credit and run slot N". The controller still guards the money
(never vends without enough credit, keeps credit on a motor fault).

```
src/protocol.ts   message types, CRC-16/CCITT-FALSE, encodeFrame / parseLine
src/transport.ts  line transport: serial (serialport, auto-reconnect) and in-process simulator link
src/simulator.ts  fake v2 controller (60 slots, credit in simulated NVS, acceptor rules, motors,
                  faults, test runs, LEDs, buzzer, door, liveness, offline light, log lines)
src/controller.ts client: hello, ping, ack matching, resync, state mirror, commands, vend recovery
src/store.ts      SQLite (node:sqlite): frames, vends, cash in, controller log lines
src/sample-products.ts  seed catalog (20 products over 60 slots) for the kiosk's first run
src/server.ts     WebSocket API for the UI (127.0.0.1)
src/main.ts       wiring, SIGTERM/SIGINT shutdown
```

Needs Node >= 22.13 (built-in `node:sqlite`; developed on Node 24).

## Environment

| Var | Default | Meaning |
| --- | --- | --- |
| `VMCU_PORT` | `/dev/vmcu` | Serial device, or `sim` for the built-in simulator |
| `VEND_DB` | `./data/vend.db` | SQLite file (directory is created) |
| `VEND_WS_PORT` | `8765` | WebSocket port, always bound to 127.0.0.1 |
| `VEND_WS_ORIGINS` | (empty = any) | Comma-separated allowed `Origin` headers, e.g. `http://localhost:3000` |
| `SIM_FAIL_SLOT` | `23` | Simulator: slot whose vend/test ends in a motor fault (0 = none) |

## Run

```sh
pnpm install            # from the repo root (workspace)
cd daemon
pnpm dev                # tsx watch, simulator (VMCU_PORT defaults to sim here)
pnpm test               # node:test via tsx
pnpm check              # tsc --noEmit
pnpm build && pnpm start   # compiled, VMCU_PORT defaults to /dev/vmcu
```

With hardware: plug the ESP32-S3 native USB port into the PC, then
`VMCU_PORT=/dev/vmcu pnpm start` (or `/dev/ttyACM0` before the udev rule exists).
The user running the daemon needs access to the device (the `dialout` group on
Debian). If the device is missing or unplugged, the daemon keeps retrying with
backoff (0.5 s doubling to 10 s) and says `hello` again once it opens.

`serialport` ships prebuilt binaries for linux-x64, linux-arm64 and linux-arm,
so no compiler is needed on the target. Its install script is not run by pnpm
(not in `allowBuilds`); the prebuilt binary is loaded at runtime.

## WebSocket API (contract for the kiosk server)

JSON text messages on `ws://127.0.0.1:$VEND_WS_PORT`. Every request may carry an `id`
(string ≤ 64 chars, or integer) that is echoed in its answer. Each request gets exactly one
answer: its `*_result`, or `{t:"error", id?, err}`.

### Daemon → kiosk

| Message | When / fields |
| --- | --- |
| `{t:"snapshot", state, simulator, sim}` | on connect. `simulator` bool; `sim` = simulator outputs (below) or `null` |
| `{t:"state", patch}` | top-level keys of `state` that changed |
| `{t:"event", event}` | a controller event as received (table below) |
| `{t:"vend_recovered", outcome}` | a vend result the daemon learned from `status.last_vend` after a detach or lost frames (no live `vend_ok`/`vend_failed` was seen). `outcome` = `{slot, price, result:"ok"\|"failed", reason, credit, recovered:true}` |
| `{t:"sim", sim}` | simulator only: its outputs changed |
| `{t:"error", id?, err}` | `bad_message` (bad JSON / field), `unknown_type`, `not_simulator`, `no_store` |

`state` = `{linkOpen, connected, machine, status, lastError, badFrames}`:

- `machine` (from the `hello` ack, null until attached):
  `{proto:2, fw, board, name, rows, cols, slots, acceptor, door_sensor}`.
- `status` (from `get_status`, kept current from events, null until read):
  `{credit, state, slot, accepting, door_open, uptime, wifi:{connected, ip}, last_vend}`.
  `state` is `idle | starting | vending | testing | fault`; `last_vend` is
  `{slot, price, result: ok|failed|start_failed|test_ok|test_failed, seq}` or `null`.

Controller events (`event.t`): `boot {fw, reason, credit}`, `bill {amount}`,
`credit {credit, source: bill|vend|clear}`, `accepting {accepting}`, `door {open}`,
`vend_started {slot, price}`, `vend_start_failed {slot, reason}`,
`vend_ok {slot, price, credit}`, `vend_failed {slot, reason, motor, credit}`,
`test_done {slot, ok, motor}`, `idle {after_fault}`. All carry `seq`.

`sim` (simulator outputs, for the SIM panel):
`{powered, attached, credit, nvs_credit, accepting, accept_wish, door_open, state, slot, offline,
fail_slot, leds:{status:{mode, color, period_ms}, rgb:{mode, color, period_ms}}, buzz}` where `buzz` is
`{pattern|null, tones:[[hz, ms]…], until (epoch ms)}` while sounding, else `null`. `offline` true
means the offline light shows (slow red pulse on `rgb`, `status` off).

### Kiosk → daemon

| Request | Fields (validated; invalid → `error bad_message`) | Answer |
| --- | --- | --- |
| `vend` | `slot` int 1–999, `price` int 1–10000 | `vend_result {slot, price, ok, err?}` |
| `test_motor` | `slot` int 1–999 | `test_motor_result {slot, ok, err?}` |
| `accept` | `on` bool | `accept_result {on, ok, accepting?, err?}` |
| `led` | `target` `status`\|`rgb`, `mode` `off`\|`on`\|`blink`\|`pulse`, `color?` `#RRGGBB` (rgb only; ignored for status), `period_ms?` 200–5000 | `led_result {ok, err?}` |
| `buzz` | exactly one of `pattern` (`ok`, `bill`, `vend`, `error`, `attention`) or `tones` (1–16 `[hz, ms]`, hz 0 or 200–8000, ms 10–2000, total ≤ 5000) | `buzz_result {ok, err?}` |
| `clear_credit` | `reason` non-blank string ≤ 40 UTF-8 bytes | `clear_credit_result {ok, cleared?, err?}` |
| `sales` | `from`, `to`: epoch ms or ISO date strings, `from <= to`, inclusive | `sales_result` (below) |
| `logs` | `limit?` 1–500 (default 100) | `logs_result {lines:[{ts, text}]}` oldest first |
| `sample_products` | — | `sample_products_result {items:[{slot, row, col, name, size, price, stock, available}]}` (60 slots, seed data) |
| `sim_bill` | simulator only; `amount` 20, 50, 100, 200, 500 or 1000 | `sim_bill_result {amount, ok, err?: "not_accepting"}` |
| `sim_door` | simulator only; `open` bool | `sim_door_result {open, ok}` |
| `sim_reboot` | simulator only | `sim_reboot_result {ok}`: controller reset; credit restored from simulated NVS |
| `sim_fail` | simulator only; `slot` int 0–999 (0 = none) | `sim_fail_result {ok, slot}`: every run of that slot (vend or test) ends in a motor fault from now on; replaces `SIM_FAIL_SLOT` |

`err` on a command result is the controller's refusal code (`invalid_slot`, `invalid_price`,
`no_credit`, `busy`, `door_open`, `start_failed`, `bad_command`, `not_attached`) or a link
error: `not_connected`, `timeout`, `disconnected`.

Notes for the kiosk:

- `vend_result.ok` / `test_motor_result.ok` only mean the motor was asked to start. Wait for
  `vend_ok` / `vend_failed` / `vend_start_failed` (or `test_done`) events, or `vend_recovered`.
- Bill acceptance starts **off** after every attach. Send `accept {on:true}` when the screen is
  ready. The daemon remembers the last `accept` and `led` per target and re-sends them after it
  re-attaches (controller reboot, detach), so the kiosk does not have to. When the **last**
  WebSocket client disconnects, the daemon sends `accept {on:false}` (no screen, no bills).
- `accept_result.accepting` is the real state after the controller's rules (host attached,
  wish on, no motor running, door closed). Follow `status.accepting` / `accepting` events.
- `clear_credit` is for staff only: the kiosk must check the staff PIN and put who did it
  in `reason` (e.g. `"refund by ana"`); the daemon logs the frame.
- The controller sounds and lights nothing on its own while attached: the kiosk decides every
  `buzz` and `led` (e.g. `buzz bill` on a `bill` event).

`sales_result {from, to, totals:{cash_in, sales, vends, failed}, items:[{slot, qty, total}],
recent:[{ts, kind:"vend"|"cash", slot, amount, result, reason, credit_after}]}`: `cash_in`
sums the `bill` events; `sales`/`vends` count `ok` vends, `failed` counts `failed` vends
(refused requests are not counted). `recent` is the last 50 bills and ok/failed vends,
newest first. Product names are not included: the kiosk joins them by slot.

## SQLite

- `frames`: every frame both ways (`dir` rx/tx, `t`, `seq`, `cmd_id`, raw line),
  except `ping` and its ack. Capped at 100k rows.
- `vends`: `slot, price, result (ok|failed|refused), reason, credit_after`. `price` is the
  price the kiosk sent. `stock_after` is a v1 column, NULL from v2 on (kept, never dropped).
  Recovered results (`vend_recovered`) are stored like live ones. Test runs are not stored here.
- `logs`: controller log lines (non-`~` lines). Capped at 10k rows.
- `cash_in`: `ts, amount, credit_after`, one row per `bill` event. Bills inserted while the
  daemon was not attached are not seen.

Schema changes are additive only (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN`); existing
data is never dropped.

## Simulator

`VMCU_PORT=sim` runs an in-process fake controller that speaks v2 the way the firmware will:

- Acceptance needs: host attached, `accept {on:true}` since that attach, no motor running,
  door closed. Off after every `hello` and on detach; back on by itself after a motor stops
  or the door closes, while the wish holds. Every change sends an `accepting` event.
- Vend: checks slot, price (1–10000), busy, door, credit, in that order. Ack, `accepting:false`,
  `vend_started`; then `credit {source:"vend"}` + `vend_ok`, `idle`, `accepting:true`. Slot
  `SIM_FAIL_SLOT` faults: `vend_failed` (credit kept), fault hold, `idle {after_fault:true}`.
- `test_motor`: no credit, allowed with the door open; `test_done`, then `idle`.
- Credit lives in a simulated NVS: written on every change, restored by `sim_reboot`
  (`boot {credit}`). Restarting the daemon starts a new simulator with credit 0.
- Liveness 5 s: on detach it logs `[HOST] lost`, inhibits the acceptor and shows the offline
  light; a running vend finishes and is reported in `status.last_vend`.
- Bills via `sim_bill`, door via `sim_door`, reset via `sim_reboot`, faulty motor via `sim_fail`. LED and buzzer state in `sim`.

## Stable device name (udev, idea only)

The ESP32-S3 native USB enumerates as a CDC ACM device with the Espressif USB
VID `303a` (`/dev/ttyACM*`). A rule like the one below, installed by the OS
provisioning script, gives it a stable name. Pin the serial number so a second
Espressif device (a dev board on the bench) is not picked up:

```
# /etc/udev/rules.d/99-vmcu.rules
SUBSYSTEM=="tty", ATTRS{idVendor}=="303a", ATTRS{serial}=="<board serial>", SYMLINK+="vmcu", GROUP="dialout", MODE="0660"
```

Find the serial with `udevadm info -a -n /dev/ttyACM0 | grep -m1 serial`, then
`sudo udevadm control --reload && sudo udevadm trigger`.

## Notes on the protocol

- `seq` lower than or equal to the last one, or a `boot` event, is treated as a
  reboot: the daemon says `hello` again and resyncs (`get_status`). A gap triggers
  `get_status`.
- If our vend's result frames were lost or sent while detached, the resync reads
  `status.last_vend`: a result for the same slot with `seq >=` the vend ack's `seq` is ours,
  and is reported as `vend_recovered` and stored. If the controller rebooted mid-vend
  (`last_vend` null), the outcome is unknown and `lastError` says so.
- Two consecutive ping timeouts, or an `ack` with `not_attached`, make the
  daemon say `hello` again.
- Simulator choices where the spec is silent: the offline light is red, `pulse`, 3000 ms;
  it stays after a `hello` until the host sends `led`. A `vend_start_failed` (supervisor
  refuses after the ack) is followed by `idle {after_fault:false}`. `last_vend.price` is 0
  for test runs; `last_vend.seq` is the seq of the frame that reported the result (or the
  last seq used, if it was detached). A command with a missing or bad `id` gets
  `bad_command` with `id:0`. `clear_credit` with zero credit acks `cleared:0` and sends no
  `credit` event.
