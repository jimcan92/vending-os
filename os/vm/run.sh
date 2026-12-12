#!/bin/bash
# os/vm/run.sh: headless QEMU/KVM test VM for os/install.sh (see os/vm-test.md).
#
#   run.sh install          unattended Debian 13 install (preseed), powers off when done
#   run.sh start            boot the installed VM in the background
#   run.sh ssh [cmd...]     ssh to the guest as root (port 2222)
#   run.sh shot <file.png>  screenshot of the VM screen (tty1, the kiosk)
#   run.sh stop             power off (ACPI); "run.sh kill" pulls the plug
#   run.sh status           is it running?
#
# Files live in $VMDIR (default ~/vms/vending-os): the netinst ISO (any
# *netinst.iso there, or $ISO), vos.qcow2, id_vos (SSH key), CREDENTIALS.txt
# (generated root password), install.log / serial.log, qemu.pid, monitor.sock.
# Needs qemu-system-x86_64, qemu-img, openssl, python3; `uv` (pycdlib) or
# bsdtar to pull the installer kernel out of the ISO. Runs QEMU via `sg kvm`
# when /dev/kvm is not writable by the current shell.
#
# Env: VMDIR, ISO, REPO (shared read-only over 9p as tag "vos"), SMP (2), MEM (4096),
# DISK_SIZE (20G), SSH_PORT (2222).
set -euo pipefail

VMDIR=${VMDIR:-$HOME/vms/vending-os}
REPO=${REPO:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}
SMP=${SMP:-2}
MEM=${MEM:-4096}
DISK_SIZE=${DISK_SIZE:-20G}
SSH_PORT=${SSH_PORT:-2222}
DISK=$VMDIR/vos.qcow2
KEY=$VMDIR/id_vos
MON=$VMDIR/monitor.sock
PIDFILE=$VMDIR/qemu.pid
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

die() { echo "run.sh: $*" >&2; exit 1; }

qemu() {
	local cmd=(qemu-system-x86_64 -enable-kvm -machine q35 -cpu host -smp "$SMP" -m "$MEM" "$@")
	if [ -w /dev/kvm ]; then "${cmd[@]}"; else sg kvm -c "$(printf '%q ' "${cmd[@]}")"; fi
}

running() { [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; }

monitor() {
	# monitor <hmp command>: send one command to the QEMU monitor socket.
	python3 - "$MON" "$1" <<'EOF'
import socket, sys, time
s = socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); s.settimeout(5)
time.sleep(0.2); s.recv(65536)
s.sendall((sys.argv[2] + "\n").encode()); time.sleep(1.5)
try: print(s.recv(65536).decode(errors="replace").split("\n", 1)[-1].replace("(qemu)", "").strip())
except socket.timeout: pass
EOF
}

ssh_vm() {
	ssh -i "$KEY" -p "$SSH_PORT" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
		-o LogLevel=ERROR -o ConnectTimeout=5 root@127.0.0.1 "$@"
}

extract_kernel() {
	local iso=$1 out=$VMDIR/iso-boot
	[ -s "$out/vmlinuz" ] && [ -s "$out/initrd.gz" ] && return
	mkdir -p "$out"
	if command -v bsdtar >/dev/null; then
		bsdtar -xf "$iso" -C "$out" --strip-components=1 install.amd/vmlinuz install.amd/initrd.gz
	elif command -v uv >/dev/null; then
		uv run -q --with pycdlib python3 -I - "$iso" "$out" <<'EOF'
import sys, pycdlib
iso = pycdlib.PyCdlib(); iso.open(sys.argv[1])
for name in ("vmlinuz", "initrd.gz"):
    iso.get_file_from_iso(f"{sys.argv[2]}/{name}", rr_path=f"/install.amd/{name}")
iso.close()
EOF
	else
		die "need bsdtar or uv to extract the installer kernel from $iso"
	fi
}

install_vm() {
	local iso=${ISO:-}
	[ -n "$iso" ] || iso=$(find "$VMDIR" -maxdepth 1 -name "*netinst.iso" | sort | head -n 1)
	[ -f "$iso" ] || die "no netinst ISO in $VMDIR (set ISO=...)"
	! running || die "the VM is running"
	[ ! -e "$DISK" ] || die "$DISK exists; delete it to reinstall"
	extract_kernel "$iso"

	[ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N '' -C vos-test -f "$KEY"
	if [ ! -f "$VMDIR/CREDENTIALS.txt" ]; then
		local pw
		pw=$(python3 -c 'import secrets; print(secrets.token_urlsafe(12))')
		umask 077
		printf 'root password: %s\nssh: %s ssh\n' "$pw" "$0" >"$VMDIR/CREDENTIALS.txt"
		umask 022
	fi
	local pw hash pub
	pw=$(sed -n 's/^root password: //p' "$VMDIR/CREDENTIALS.txt")
	hash=$(openssl passwd -6 "$pw")
	pub=$(cat "$KEY.pub")
	web=$VMDIR/preseed-web
	mkdir -p "$web"
	sed -e "s|@ROOT_HASH@|$hash|" -e "s|@SSH_PUBKEY@|$pub|" "$HERE/preseed.cfg" >"$web/preseed.cfg"
	chmod 600 "$web/preseed.cfg"

	local port
	port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
	python3 -m http.server "$port" --bind 127.0.0.1 --directory "$web" >"$VMDIR/http.log" 2>&1 &
	http_pid=$!
	trap 'kill "$http_pid" 2>/dev/null; rm -f "$web/preseed.cfg"' EXIT

	qemu-img create -q -f qcow2 "$DISK" "$DISK_SIZE"
	echo "run.sh: installing (log: $VMDIR/install.log); this takes 10-20 minutes"
	qemu -drive "file=$DISK,if=virtio,format=qcow2" \
		-cdrom "$iso" \
		-kernel "$VMDIR/iso-boot/vmlinuz" -initrd "$VMDIR/iso-boot/initrd.gz" \
		-append "auto=true priority=critical preseed/url=http://10.0.2.2:$port/preseed.cfg hostname=vos domain=local console=ttyS0,115200" \
		-nic user,model=virtio-net-pci \
		-display none -serial "file:$VMDIR/install.log" -no-reboot
	echo "run.sh: installer finished; boot with: $0 start"
}

start_vm() {
	! running || die "already running (pid $(cat "$PIDFILE"))"
	[ -f "$DISK" ] || die "no $DISK; run: $0 install"
	rm -f "$MON"
	qemu -drive "file=$DISK,if=virtio,format=qcow2" \
		-nic "user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:$SSH_PORT-:22" \
		-vga virtio -display none \
		-device i6300esb -action watchdog=reset \
		-device qemu-xhci -device usb-tablet \
		-virtfs "local,path=$REPO,mount_tag=vos,security_model=none,readonly=on" \
		-serial "file:$VMDIR/serial.log" \
		-monitor "unix:$MON,server,nowait" \
		-daemonize -pidfile "$PIDFILE"
	echo "run.sh: started (pid $(cat "$PIDFILE")); waiting for ssh"
	for _ in $(seq 90); do
		ssh_vm true 2>/dev/null && { echo "run.sh: ssh is up: $0 ssh"; return; }
		sleep 2
	done
	die "ssh did not come up in 3 minutes (see $VMDIR/serial.log)"
}

shot() {
	local out=${1:?usage: run.sh shot <file.png>}
	running || die "not running"
	out=$(realpath -m "$out")
	local ppm=$VMDIR/.shot.ppm
	rm -f "$ppm"
	monitor "screendump $ppm" >/dev/null
	[ -s "$ppm" ] || die "screendump failed"
	if command -v uv >/dev/null; then
		uv run -q --with pillow python3 -I -c 'import sys; from PIL import Image; Image.open(sys.argv[1]).save(sys.argv[2])' "$ppm" "$out"
		rm -f "$ppm"
	else
		mv "$ppm" "${out%.png}.ppm"; out=${out%.png}.ppm
	fi
	echo "$out"
}

stop_vm() {
	running || { echo "run.sh: not running"; return; }
	monitor system_powerdown >/dev/null
	for _ in $(seq 60); do running || { echo "run.sh: stopped"; return; }; sleep 2; done
	die "still running after 2 minutes; try: $0 kill"
}

case "${1:-}" in
	install) install_vm ;;
	start) start_vm ;;
	ssh) shift; ssh_vm "$@" ;;
	shot) shift; shot "$@" ;;
	stop) stop_vm ;;
	kill) running && kill "$(cat "$PIDFILE")"; rm -f "$PIDFILE" ;;
	status) if running; then echo "running (pid $(cat "$PIDFILE"))"; else echo "stopped"; fi ;;
	monitor) shift; monitor "$*" ;;
	-h | --help | "") sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//' ;;
	*) die "unknown command: $1 (try --help)" ;;
esac
