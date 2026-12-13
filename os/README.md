# os/: turn Debian 13 into the vending kiosk

`install.sh` provisions a fresh **Debian 13 (trixie) minimal** install (amd64 or
arm64) as a locked-down kiosk: Cage + Chromium on tty1, the kiosk web server, the
vend-daemon, a stable `/dev/vmcu`, no VT switching, a hardware watchdog, and an
optional read-only root.

| Path | What |
| --- | --- |
| `/opt/vending-os` | the built app (root-owned); `/opt/vending-os.prev` = previous build |
| `/opt/node` | Node.js 24 from nodejs.org (checksum-verified); pnpm via corepack |
| `/var/lib/vending-os` | data, owned by `kiosk`: `kiosk.db` (staff, settings, products), `products/` (photos), `vend.db` (daemon log, sales) |
| `/etc/vending-os/kiosk.conf` | `PORT`, `VMCU_PORT`, `VMCU_SERIAL`, `ROTATE`, `URL`, `STATS_URL`, `STATS_TOKEN` (never overwritten) |
| units | `vend-daemon`, `vending-os` (after the daemon), `kiosk-ui` (Cage on tty1); all `User=kiosk`, `Restart=always`. `vending-report.timer` runs `vending-report.service` (stats upload) every 5 minutes |
| helpers in `/usr/local/sbin` | `kiosk-lock`, `vmcu-flash`, `vmcu-udev`, `vending-os-update` (each has `--help`) |

The kiosk web server listens on **127.0.0.1 only**, and staff pages answer loopback
requests only (`STAFF_REMOTE` is removed from the unit environment even if
`kiosk.conf` sets it).

## 1. Install Debian 13

Use the netinst ISO (amd64 or arm64).

- **Partitioning:** pick *Guided - use entire disk*, then **"Separate /home
  partition"**. The kiosk data goes to `/home/vending-os-data`, bind-mounted at
  `/var/lib/vending-os`, so it stays writable when the root is read-only. With
  "All files in one partition" everything works except `kiosk-lock on`. A
  partition mounted directly at `/var/lib/vending-os` works too.
- **Software selection:** untick *Debian desktop environment* and *GNOME*. Tick
  *SSH server* if you want remote access (recommended), plus *standard system
  utilities*.
- Create an admin user. If you set a root password, `sudo` is not installed:
  use `su -` for the commands below.

## 2. Get the repo and install

```sh
su -                                   # or use sudo if your admin user has it
apt install -y git                     # or copy the folder over (USB stick, scp)
git clone https://github.com/jimcan92/vending-os.git /root/vending-os
cd /root/vending-os
./os/install.sh
```

This takes a while the first time: Chromium, fonts, Node and the pnpm install.
For a VM or demo without a controller, set `VMCU_PORT=sim` in
`/etc/vending-os/kiosk.conf` before rebooting.

## 3. Reboot

```sh
systemctl reboot
```

The screen shows the shop after boot. Rotate a portrait screen with
`ROTATE=90` (or `180`, `270`) in `kiosk.conf`, then
`systemctl restart kiosk-ui`.

## 4. First staff PIN

There is no default PIN. `scripts/staff.mjs` opens `$KIOSK_DB` (default
`./data/kiosk.db`, relative to the current folder) or `--db <path>`. On the
kiosk the database is `/var/lib/vending-os/kiosk.db`. Run the command as `kiosk`
so the file keeps the right owner:

```sh
cd /opt/vending-os
runuser -u kiosk -- env KIOSK_DB=/var/lib/vending-os/kiosk.db node scripts/staff.mjs add --name "Jim" --role owner
runuser -u kiosk -- env KIOSK_DB=/var/lib/vending-os/kiosk.db node scripts/staff.mjs list
```

Roles: `owner` (everything), `admin` (runs the machine: products, settings and
staff-role accounts) and `staff` (stock, fill, motor tests). Owners and admins
can add more accounts later from the Staff page.

## 5. Controller and firmware

Plug the vmcu board's **native USB** port into the PC, then check that it shows up:

```sh
vmcu-udev --list          # e.g. /dev/ttyACM0  303a:1001  serial=F4:12:FA:01:02:03
                          #      /dev/vmcu -> /dev/ttyACM0
```

The firmware (`esp32-s3-v5`) uses the ESP32-S3's built-in USB-Serial/JTAG
(`ARDUINO_USB_MODE=1`), USB ID **303a:1001**. The udev rule matches that ID. To
pin one board (e.g. a second Espressif board on the bench), set
`VMCU_SERIAL=<serial>` in `kiosk.conf` and run `vmcu-udev` again. If the firmware
is ever switched to TinyUSB CDC (`ARDUINO_USB_MODE=0`), the PID changes: update
`PID` in `vmcu-udev`.

**Flashing.** On a PC with PlatformIO, in the vmcu repo:

```sh
pio run -e esp32-s3-v5
mkdir -p vmcu-fw && cp .pio/build/esp32-s3-v5/{bootloader,partitions,firmware}.bin vmcu-fw/
cp ~/.platformio/packages/framework-arduinoespressif32/tools/partitions/boot_app0.bin vmcu-fw/
```

Copy `vmcu-fw/` to the kiosk, then:

```sh
vmcu-flash vmcu-fw        # stops vend-daemon, flashes 0x0/0x8000/0xe000/0x10000, starts it again
```

Use this folder form. It never writes NVS (0x9000), so the credit the controller
holds, the board name and WiFi settings survive. `vmcu-flash --app firmware.bin`
writes only the app (0x10000) and clears otadata so the board boots it even
after a WiFi OTA. A single **merged** image (`esptool merge_bin`) is refused
unless you pass `--merged`: merge_bin fills 0x9000-0xdfff with 0xFF, which
**erases NVS, including saved credit**.

## 6. Remote access (Tailscale)

`install.sh` installs Tailscale (skip it with `TAILSCALE=0 ./os/install.sh`).
Tailscale gives the kiosk a private address on your own network of devices
(your "tailnet"). You can reach the kiosk from anywhere, over any WiFi or mobile
data, and no port is opened to the internet.

1. On the kiosk, log in once:

   ```sh
   tailscale up --ssh      # open the link it prints, on your phone, and sign in
   ```

   Or pass a pre-made auth key to the install instead (Tailscale admin console →
   Settings → Keys): `TS_AUTHKEY=tskey-... ./os/install.sh`. The key is not saved.
2. In the admin console (login.tailscale.com → Machines), open the kiosk's
   **⋯** menu and choose **Disable key expiry**. Otherwise it logs out after 180 days.
3. On your phone: install the Tailscale app (same account), plus an SSH app
   (Termux: `pkg install openssh`, or JuiceSSH). Then:

   ```sh
   ssh admin@<kiosk-name>   # the name shown in the Tailscale app; then su - for root
   ```

`--ssh` turns on Tailscale SSH. The default tailnet policy lets you log in as
normal users, not as root, so connect as your admin user and use `su -`.

Log in **before** `kiosk-lock on`. While the kiosk is locked, changes Tailscale
makes to its own state are kept in RAM and lost at reboot. The login stays,
because it was saved before the lock.

## 7. Lock

When everything works:

```sh
kiosk-lock on && systemctl reboot
kiosk-lock status
```

When the kiosk is locked, `/` is an overlay with writes going to RAM (Debian's
`overlayroot`, `tmpfs:swap=1,recurse=0`). Changes to `/etc`, `/opt` and
`/var/log` vanish at reboot. Only `/home` and `/var/lib/vending-os` persist.
To change anything (update, apt, config):

```sh
kiosk-lock off && systemctl reboot
# ... make changes ...
kiosk-lock on && systemctl reboot
```

## 8. Stats dashboard

`vending-report.timer` runs `scripts/report.mjs` every 5 minutes (first run 2 minutes
after boot). It POSTs one report to the vending-stats dashboard: new vends, cash in
and error/warning log lines since the last accepted report, plus the current
products, slot health, service states, `/dev/vmcu` and lock state. It only sends;
the kiosk opens no port. If the dashboard is down, the next run sends the backlog
(500 rows per list per run).

**Connect a machine.** In the dashboard, choose **Add machine**. It shows two lines
(the token only once):

```
STATS_URL=https://vending-stats.jimcan.net/api/ingest
STATS_TOKEN=...
```

Put them in `/etc/vending-os/kiosk.conf`. The kiosk must be unlocked to edit it
(`kiosk-lock off && systemctl reboot`, edit, then `kiosk-lock on && systemctl reboot`).
`install.sh` never overwrites an existing `kiosk.conf`, so on a machine installed
before this feature, **append the two lines by hand**. Both empty = reporting off
(the timer still runs and logs "stats reporting off"). No restart is needed: each
run reads the file.

**Check it:**

```sh
systemctl list-timers vending-report.timer      # next and last run
journalctl -u vending-report -n 20              # "sent: 3 vends, ..." or the error
systemctl start vending-report.service          # send one now
cd /opt/vending-os && runuser -u kiosk -- env KIOSK_DB=/var/lib/vending-os/kiosk.db \
  VEND_DB=/var/lib/vending-os/vend.db node --disable-warning=ExperimentalWarning \
  scripts/report.mjs --dry-run                  # print the report, send nothing
```

The last accepted cursor is in `/var/lib/vending-os/report-state.json`. Deleting it
is safe: the server ignores rows it already has. A 401 means the token is wrong or
the machine was disabled in the dashboard.

## Updates

```sh
git -C /root/vending-os pull          # or copy a new folder over
vending-os-update /root/vending-os    # builds in /opt/vending-os.next, swaps, restarts
```

The data and `kiosk.conf` are kept. Updates are refused while the kiosk is
locked. To roll back to the previous build, see `vending-os-update --help`.

## Troubleshooting

```sh
systemctl status vend-daemon vending-os kiosk-ui
journalctl -u vend-daemon -b          # controller link: "[vmcu] attached", serial errors
journalctl -u vending-os -b           # web server
journalctl -u kiosk-ui -b             # Cage / Chromium / rotation ("kiosk-session: ...")
journalctl -b -p warning              # everything at warning or above
curl -sI http://localhost:3003/       # is the app answering?
```

Logs are kept across reboots (max 200 MB). While locked, they live in RAM and
only cover the current boot.

**Getting a shell.** Ctrl+Alt+F2 and the other VTs are disabled on purpose (Cage
blocks VT switching, `NAutoVTs=0`), and Ctrl+Alt+Del is masked. Your options:

1. **SSH:** over Tailscale from anywhere (`ssh admin@<kiosk-name>`, see section 6),
   or `ssh admin@<kiosk-ip>` on the same network if you installed the SSH server.
2. **GRUB:** reboot. While the screen is blank at the start of boot, press **Esc**
   (or hold **Shift**) to show the menu (it is hidden, 3 s timeout). Select the
   Debian entry, press **e**, and add the following to the end of the line
   starting with `linux`:

   ```
   systemd.unit=multi-user.target overlayroot=disabled
   ```

   Then press Ctrl+X to boot. The kiosk screen does not start, the root is writable
   for this boot, and tty1 shows a normal login. Log in and fix things, e.g.
   `kiosk-lock off` to unlock for good, or edit `kiosk.conf`.
3. *Advanced options → recovery mode* in GRUB (needs the root password).

**Black screen, then nothing:** `journalctl -u kiosk-ui -b`. "waiting for
http://localhost:3003/" means the web server is not up (`journalctl -u vending-os`).

**`/dev/vmcu` missing:** `vmcu-udev --list`. Check that the cable is in the native
USB port, not the UART port, and that `VMCU_SERIAL` (if set) matches.

**The machine rebooted by itself:** the hardware watchdog (`RuntimeWatchdogSec=30s`)
or a kernel panic (`kernel.panic=10`). Check `journalctl -b -1`.

**Mouse cursor visible:** Cage has no option to hide the cursor. With a
touchscreen and no mouse it normally does not show. If it does, the fix is
`cursor: none` in the kiosk CSS.

## What install.sh changes on the system

Packages: `cage wlr-randr chromium libgl1-mesa-dri libegl-mesa0 libpam-systemd dbus
fontconfig fonts-dejavu-core fonts-noto-core fonts-noto-color-emoji fonts-noto-cjk
esptool curl ca-certificates git rsync xz-utils initramfs-tools overlayroot`
(`--no-install-recommends`). It also installs `python3 make g++`, but only if the
serialport prebuilt binary fails to load. Unless `TAILSCALE=0`, it adds the
Tailscale apt repository (`/etc/apt/sources.list.d/tailscale.list`,
`/usr/share/keyrings/tailscale-archive-keyring.gpg`), installs `tailscale` and
enables `tailscaled`.

Files: `/etc/systemd/system/{vend-daemon,vending-os,kiosk-ui,vending-report}.service`,
`/etc/systemd/system/vending-report.timer` (enabled; stats upload every 5 minutes),
`/opt/vending-os/VERSION` (`<git short sha> <commit date>`, when installed from a git checkout),
`/usr/local/lib/vending-os/kiosk-session`, `/usr/local/sbin/*`,
`/etc/chromium/policies/managed/vending-os.json` (no dev tools, translate,
password manager, downloads, printing, `file://`),
`/etc/udev/rules.d/99-vmcu.rules`, `/etc/systemd/logind.conf.d/90-vending-os.conf`
(`NAutoVTs=0`, `ReserveVT=0`), `/etc/sysctl.d/90-vending-os.conf` (`kernel.sysrq=0`,
`kernel.panic=10`), `/etc/systemd/journald.conf.d/90-vending-os.conf` (persistent,
200M), `/etc/systemd/system.conf.d/90-vending-os-watchdog.conf`
(`RuntimeWatchdogSec=30s`, `RebootWatchdogSec=2min`),
`/etc/systemd/system/systemd-remount-fs.service.d/90-vending-os-overlayroot.conf`
(when locked, remounts the overlay root read-write; without it `/` stays
read-only and boot ends "degraded"),
`/etc/default/grub.d/90-vending-os.cfg` (`quiet splash loglevel=3 consoleblank=0`,
hidden menu). It also adds one `/etc/fstab` bind line when `/home` is separate.
It masks `ctrl-alt-del.target` and sets the default target to `graphical.target`.
