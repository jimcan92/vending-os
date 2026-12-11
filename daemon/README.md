# vend-daemon

Runs on the vending machine's mini PC (x86 or ARM). It owns the USB serial link
to the vmcu ESP32-S3 controller, speaks the host protocol
(`vmcu/docs/HOST_PROTOCOL.md`, v1), keeps a mirror of the machine state, logs
traffic to SQLite and serves a WebSocket on localhost for the kiosk UI.

The controller stays the authority for credit, prices, stock and vend checks.
The daemon only asks and reports.

```
src/protocol.ts   message types, CRC-16/CCITT-FALSE, encodeFrame / parseLine
src/transport.ts  line transport: serial (serialport, auto-reconnect) and in-process simulator link
src/simulator.ts  fake controller (60 slots, credit, vends, faults, liveness, log lines)
src/controller.ts client: hello, ping, ack matching, resync, state mirror, change events
src/store.ts      SQLite (node:sqlite): frames, vends, controller log lines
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
| `SIM_FAIL_SLOT` | `23` | Simulator: slot whose vend ends in a motor fault (0 = none) |
| `SIM_HOST_REQUIRED` | unset | Simulator: `1` starts with `host_required` on |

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

## WebSocket API

Daemon → UI:

- `{t:"snapshot", state, simulator}` on connect. `state` is
  `{linkOpen, connected, machine, status, catalog, lastError, badFrames, door}`.
  `door` is `{open}` from the last `door` event, or `null` when unknown (treated as closed).
- `{t:"state", patch}`: the top-level state keys that changed.
- `{t:"event", event}`: a controller event as received (`credit`, `vend_started`,
  `vend_ok`, `vend_failed`, `idle`, `catalog_changed`, `boot`, …).
- `{t:"vend_result", id?, slot, ok, err?}`: answer to `vend`. `err` is the
  controller's refusal code (`no_credit`, `sold_out`, …) or `not_connected`,
  `timeout`, `disconnected`.
- `{t:"sim_bill_result", id?, amount, ok, err?}`
- `{t:"sim_door_result", id?, open, ok}`
- `{t:"sales_result", id?, from, to, totals:{cash_in, sales, vends, failed}, items:[{slot, name, qty, total}], recent:[{ts, kind, slot, name, amount, result, reason, credit_after}]}`:
  answer to `sales`. `cash_in` sums the bills (`cash_in` table); `sales`/`vends`
  count `ok` vends, `failed` counts `failed` vends (refused taps are not counted).
  `recent` is the last 50 bills and ok/failed vends in the range, newest first.
- `{t:"logs_result", id?, lines:[{ts, text}]}`: answer to `logs`, oldest first.
- `{t:"error", id?, err}` with `bad_message`, `unknown_type`, `not_simulator` or `no_store`.

UI → daemon (an optional `id`, string or integer, is echoed back):

- `{t:"vend", slot}`
- `{t:"sim_bill", amount}`: simulator only; amount one of 20, 50, 100, 200, 500, 1000.
- `{t:"sim_door", open}`: simulator only; `open` is a boolean. Opens or closes the
  simulated door switch, which sends a `door` event.
- `{t:"sales", from, to}`: epoch ms or ISO date strings, `from <= to`, both inclusive.
- `{t:"logs", limit?}`: last `limit` controller log lines, 1–500 (default 100).

`vend_result.ok` only means the motor started. Wait for the `vend_ok` or
`vend_failed` event for the outcome.

## SQLite

- `frames`: every frame both ways (`dir` rx/tx, `t`, `seq`, `cmd_id`, raw line),
  except `ping` and its ack. Capped at 100k rows.
- `vends`: `slot, price, result (ok|failed|refused), reason, credit_after, stock_after`.
- `logs`: controller log lines (non-`~` lines). Capped at 10k rows.
- `cash_in`: `ts, amount, credit_after`, one row per bill: a `credit` event above
  the credit the daemon knew. Bills inserted while the daemon was not attached
  are not seen. (Added later as a new table; existing databases gain it on start.)

The controller's `/txns.json` remains the record of truth.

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

- A 60-slot `get_catalog` ack is about 6 KB (5.9 KB with the sample catalog), over the spec's 1024-byte frame
  limit. The daemon accepts frames up to 64 KiB on receive and enforces 1024
  bytes only on what it sends. The firmware and spec need to agree on this
  (raise the limit for that ack, or page the catalog).
- `seq` lower than or equal to the last one, or a `boot` event, is treated as a
  reboot: the daemon says `hello` again and resyncs. A gap triggers
  `get_status` + `get_catalog`. `catalog_changed` re-reads the catalog.
- `{t:"door", seq, open}` is a proposed event for HOST_PROTOCOL v1.1. **The real
  firmware does not send it yet**; only the simulator does (on `sim_door`, and once
  right after `hello` attaches while the door is open). The daemon stores it as
  `state.door` and resets it to `null` on detach/reboot. The kiosk uses it only to
  shorten the staff gesture (door open: one logo tap opens the PIN pad; a PIN is
  always required). Until the firmware sends it, the real machine uses the normal
  hold-logo-then-clock gesture.
- Two consecutive ping timeouts, or an `ack` with `not_attached`, make the
  daemon say `hello` again.
