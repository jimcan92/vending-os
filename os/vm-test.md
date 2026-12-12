# Testing os/install.sh in a QEMU VM

This test covers a full install on Debian 13 in QEMU/KVM (x86_64 host), with the
controller simulator (`VMCU_PORT=sim`) in place of a real `/dev/vmcu`.

Host packages (Debian/Ubuntu): `qemu-system-x86 qemu-utils ovmf` (OVMF only for
the UEFI variant). Your user needs `/dev/kvm` access (group `kvm`).

## Quick path: headless and unattended (`os/vm/run.sh`)

`os/vm/run.sh` does sections 1-4 without a display or installer questions. It
keeps everything in `$VMDIR` (default `~/vms/vending-os`), outside the repo.

```sh
mkdir -p ~/vms/vending-os && cd ~/vms/vending-os
# put a verified netinst ISO here (see section 1), then:
R=/path/to/vending-os/os/vm/run.sh
$R install            # ~5-15 min, powers off when done (log: install.log)
$R start              # background, headless; waits for ssh
$R ssh                # root shell (key id_vos; no password needed)
$R shot shop.png      # screenshot of the VM screen (needs uv for PNG, else .ppm)
$R stop               # ACPI power-off
```

- `install` pulls `install.amd/{vmlinuz,initrd.gz}` out of the ISO (bsdtar, or
  `uv` + pycdlib; no root), fills `os/vm/preseed.cfg` with a **generated** root
  password (saved to `$VMDIR/CREDENTIALS.txt`, never in the repo) and a new
  SSH key (`$VMDIR/id_vos`), serves it on a random 127.0.0.1 port (the guest
  sees it at `10.0.2.2`) and boots the installer with
  `auto=true priority=critical preseed/url=...`.
- The preseed gives: en_US, Asia/Manila, hostname `vos`, deb.debian.org, root
  only (no user, no sudo), guided partitioning with a **separate /home**,
  GRUB on `/dev/vda`, tasks `standard, ssh-server`, the key in
  `/root/.ssh/authorized_keys`.
- `start` boots with the devices from section 3 (`i6300esb`, `usb-tablet`, the
  repo on 9p tag `vos`, ssh on `127.0.0.1:2222`), `-display none`, serial in
  `serial.log`, monitor socket `monitor.sock` (`$R monitor info status`).
- If `/dev/kvm` is not writable in the current shell (just added to `kvm`), it
  runs QEMU via `sg kvm`.
- Env: `SMP` (2), `MEM` (4096), `DISK_SIZE` (20G), `SSH_PORT` (2222), `ISO`, `REPO`.

Then in the guest (`$R ssh`), as root:

```sh
mkdir -p /mnt/vos && mount -t 9p -o trans=virtio,version=9p2000.L,ro vos /mnt/vos
mkdir -p /root/vending-os
tar -C /mnt/vos --exclude=./node_modules --exclude='*/node_modules' --exclude=./build \
  --exclude=./data --exclude=./.svelte-kit --exclude=./daemon/data --exclude=./daemon/dist \
  --exclude=./.git --exclude=./graphify-out -cf - . | tar -C /root/vending-os -xf -
mkdir -p /etc/vending-os
sed 's|^VMCU_PORT=.*|VMCU_PORT=sim|' /root/vending-os/os/files/kiosk.conf >/etc/vending-os/kiosk.conf
/root/vending-os/os/install.sh && systemctl reboot
```

(The fresh system has no rsync yet, hence tar.) Re-run the `tar` line to pick
up host-side edits. Then go through the checklist in section 6.

## 1. Disk and ISO

```sh
mkdir -p ~/vm/vos && cd ~/vm/vos
# Current netinst: https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/
curl -LO https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/SHA256SUMS
ISO=$(awk '/netinst.iso$/ && !/edu|mac/ {print $2; exit}' SHA256SUMS)
curl -LO "https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/$ISO"
sha256sum --ignore-missing -c SHA256SUMS
qemu-img create -f qcow2 vos.qcow2 20G
```

## 2. Install Debian (BIOS boot, the simplest)

```sh
qemu-system-x86_64 -enable-kvm -machine q35 -cpu host -smp 2 -m 4096 \
  -drive file=vos.qcow2,if=virtio,format=qcow2 \
  -cdrom "$ISO" -boot once=d \
  -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:2222-:22 \
  -vga virtio -display gtk
```

In the installer:
- Partitioning: *Guided - use entire disk* → **Separate /home partition**
  (needed to test `kiosk-lock`).
- Software: untick the desktop and GNOME, tick **SSH server**.
- Set a root password (no sudo then) or leave it empty (your user gets sudo).

## 3. Boot the installed system

Same command without the CD, plus a watchdog, a touch device, and the repo
shared read-only over 9p:

```sh
REPO=/home/jimcan/dev/projects/vending-os
qemu-system-x86_64 -enable-kvm -machine q35 -cpu host -smp 2 -m 4096 \
  -drive file=vos.qcow2,if=virtio,format=qcow2 \
  -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:2222-:22 \
  -vga virtio -display gtk \
  -device i6300esb -action watchdog=reset \
  -device qemu-xhci -device usb-tablet \
  -virtfs local,path="$REPO",mount_tag=vos,security_model=none,readonly=on
```

- `-device virtio-multitouch-pci` (QEMU 8.1+) can replace `usb-tablet` for real
  touch events. `usb-tablet` is an absolute pointer, so the cursor shows.
- For GPU acceleration in the guest: `-device virtio-vga-gl -display gtk,gl=on`
  instead of `-vga virtio`. Without it, Chromium renders in software, which is
  slow but works.
- UEFI variant: add
  `-drive if=pflash,format=raw,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.fd`
  `-drive if=pflash,format=raw,file=OVMF_VARS.fd` (copy `OVMF_VARS_4M.fd` first),
  for both the install and later boots.

## 4. Get the repo into the guest

Either (a) 9p, from the share above:

```sh
# in the guest, as root
mkdir -p /mnt/vos && mount -t 9p -o trans=virtio,version=9p2000.L,ro vos /mnt/vos
rsync -a --exclude=node_modules --exclude=/build --exclude=/data --exclude=.svelte-kit \
  --exclude=/daemon/data --exclude=/daemon/dist /mnt/vos/ /root/vending-os/
```

(install.sh copies with the same excludes, so it could even run straight from
`/mnt/vos`. Copying first avoids 9p permission surprises.)

Or (b) scp/rsync over the forwarded SSH port, from the host:

```sh
cd /home/jimcan/dev/projects/vending-os
git archive --format=tar HEAD | ssh -p 2222 admin@127.0.0.1 'mkdir -p vending-os && tar -x -C vending-os'
# uncommitted work too:
rsync -a -e 'ssh -p 2222' --exclude=node_modules --exclude=/build --exclude=/data \
  --exclude=.svelte-kit --exclude=/daemon/data --exclude=/daemon/dist --exclude=.git \
  ./ admin@127.0.0.1:vending-os/
```

Or (c) `git clone https://github.com/jimcan92/vending-os.git` in the guest.

## 5. Install with the simulator

```sh
su -        # or sudo -i
mkdir -p /etc/vending-os
cp ~admin/vending-os/os/files/kiosk.conf /etc/vending-os/kiosk.conf   # path to your copy
sed -i 's|^VMCU_PORT=.*|VMCU_PORT=sim|' /etc/vending-os/kiosk.conf
~admin/vending-os/os/install.sh
systemctl reboot
```

`install.sh` keeps an existing `kiosk.conf`, so pre-seeding it with
`VMCU_PORT=sim` makes the first boot use the simulator. The **SIM** button
(bottom left) inserts bills.

## 6. Checklist

From SSH (`ssh -p 2222 admin@127.0.0.1`) after the reboot:

```sh
systemctl is-active vend-daemon vending-os kiosk-ui      # active x3
journalctl -u vend-daemon -b | grep -m1 'vend-daemon\]'   # "simulator, db /var/lib/vending-os/vend.db"
curl -sI http://localhost:3003/ | head -1                 # HTTP/1.1 200
ss -ltnp | grep -E '3003|8765'                            # both on 127.0.0.1 only
findmnt /var/lib/vending-os                               # bind from /home/vending-os-data
cat /proc/sys/kernel/sysrq                                # 0
systemctl is-enabled ctrl-alt-del.target                  # masked
busctl get-property org.freedesktop.systemd1 /org/freedesktop/systemd1 org.freedesktop.systemd1.Manager RuntimeWatchdogUSec   # 30000000
```

On the VM screen: the shop shows full screen, with no Chromium bubbles.
Ctrl+Alt+F2 does nothing. Pinch zoom and swipe-back do nothing.

- **Rotation:** set `ROTATE=90` in kiosk.conf, run `systemctl restart kiosk-ui`, and
  the screen turns. `journalctl -u kiosk-ui -b` shows any wlr-randr error.
- **Staff PIN:** `cd /opt/vending-os && runuser -u kiosk -- env KIOSK_DB=/var/lib/vending-os/kiosk.db node scripts/staff.mjs add --name Test --role owner`,
  then sign in on screen.
- **Idempotence:** run `/root/vending-os/os/install.sh` again. It should finish with
  "unchanged"/"already installed" lines, rebuild, swap, and restart.
- **Update:** `vending-os-update /root/vending-os`. Check that `/opt/vending-os.prev` exists
  and the data is still there.
- **Lock:** `kiosk-lock on && systemctl reboot`. Then `kiosk-lock status` shows
  locked. `touch /etc/x` succeeds but the file is gone after a reboot. A staff
  account or product edit made while locked survives a reboot.
  `vending-os-update` is refused. Finally `kiosk-lock off && systemctl reboot`
  shows unlocked.
- **GRUB recovery:** reboot, press Esc at the start, press `e`, add
  `systemd.unit=multi-user.target overlayroot=disabled`, and boot. tty1 shows a
  login and the root is writable.
- **Watchdog:** `echo c > /proc/sysrq-trigger` (root can still use it;
  `kernel.sysrq=0` only blocks the keyboard). The kernel panics, and the VM
  resets after about 10 s (`kernel.panic`). To test the watchdog itself, stop
  the panic reboot first: `sysctl kernel.panic=0; echo c > /proc/sysrq-trigger`.
  The kernel hangs, nobody pets the i6300esb, and the VM resets after about
  30-60 s.

## Real controller in the VM (optional)

Pass the ESP32-S3 through (on the host, your user needs access to the USB
device, or run QEMU as root):

```sh
  -device qemu-xhci -device usb-host,vendorid=0x303a,productid=0x1001
```

Then set `VMCU_PORT=/dev/vmcu`, run `systemctl restart vend-daemon`, then
`vmcu-udev --list`, and test `vmcu-flash <folder>`. The board resets into
download mode during flashing. It keeps the same USB ID, but QEMU may need the
`usb-host` device re-attached if the reset re-enumerates it.
