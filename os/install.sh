#!/bin/bash
# vending-os provisioning: turns a fresh Debian 13 (trixie) minimal install
# into the vending kiosk. Run as root from a checkout of this repo:
#
#   sudo ./os/install.sh        (or as root: ./os/install.sh)
#
# Safe to run again: it only installs what is missing and only rewrites files
# whose content changed. Each run rebuilds the app from this checkout into
# /opt/vending-os.next and swaps it in (the old build stays in /opt/vending-os.prev).
# Kept across runs: /etc/vending-os/kiosk.conf and the data in /var/lib/vending-os.
#
# Environment overrides: NODE_VERSION (default below), PNPM_VERSION (default:
# package.json "packageManager", else below), TAILSCALE=0 (skip Tailscale),
# TS_AUTHKEY (log in to Tailscale without a browser; not stored anywhere).
set -euo pipefail

NODE_VERSION=${NODE_VERSION:-24.24.0}
PNPM_DEFAULT=10.33.2

APP=/opt/vending-os
NEXT=$APP.next
PREV=$APP.prev
DATA=/var/lib/vending-os
DATA_STORE=/home/vending-os-data
ETC=/etc/vending-os
LIBEXEC=/usr/local/lib/vending-os
NODE_DIR=/opt/node
UNITS=(vend-daemon vending-os kiosk-ui)

SRC=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

log() { printf '\n==> %s\n' "$*"; }
warn() { printf 'WARNING: %s\n' "$*" >&2; }
die() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }

# put <path> <mode>: write stdin to <path> only if the content changed.
# Returns 0 when the file was written, 1 when it was already up to date.
put() {
	local path=$1 mode=$2 tmp
	tmp=$(mktemp) || die "mktemp failed"
	cat >"$tmp" || die "could not read input for $path"
	if [ -f "$path" ] && cmp -s "$tmp" "$path"; then
		rm -f "$tmp"
		chmod "$mode" "$path"
		return 1
	fi
	install -D -m "$mode" "$tmp" "$path" || die "could not write $path"
	rm -f "$tmp"
	echo "  wrote $path"
}

preflight() {
	[ "$(id -u)" = 0 ] || die "run as root: sudo ./os/install.sh"
	[ -f "$SRC/package.json" ] && [ -f "$SRC/pnpm-lock.yaml" ] && [ -f "$SRC/daemon/package.json" ] \
		|| die "$SRC does not look like a vending-os checkout"
	[ -f /etc/debian_version ] || die "this script is for Debian 13 (trixie)"
	# shellcheck source=/dev/null
	. /etc/os-release
	[ "${VERSION_CODENAME:-}" = trixie ] || warn "made for Debian 13 (trixie); this is ${PRETTY_NAME:-unknown}"
	[ "$(findmnt -n -o FSTYPE /)" != overlay ] \
		|| die "root is locked (kiosk-lock). Run 'kiosk-lock off', reboot, then run this again."
	case "$(dpkg --print-architecture)" in
		amd64) NODE_ARCH=x64 ;;
		arm64) NODE_ARCH=arm64 ;;
		*) die "unsupported architecture $(dpkg --print-architecture) (amd64 or arm64)" ;;
	esac
}

packages() {
	log "Debian packages"
	local want=(
		cage wlr-randr chromium
		libgl1-mesa-dri libegl-mesa0 libpam-systemd dbus
		fontconfig fonts-dejavu-core fonts-noto-core fonts-noto-color-emoji fonts-noto-cjk
		esptool curl ca-certificates git rsync xz-utils
		initramfs-tools overlayroot
	)
	local missing=() p
	for p in "${want[@]}"; do
		dpkg-query -W -f='${Status}' "$p" 2>/dev/null | grep -q 'install ok installed' || missing+=("$p")
	done
	if [ "${#missing[@]}" -eq 0 ]; then
		echo "  all installed"
		return
	fi
	export DEBIAN_FRONTEND=noninteractive
	apt-get update
	apt-get install -y --no-install-recommends "${missing[@]}"
}

node_install() {
	log "Node.js $NODE_VERSION ($NODE_ARCH) in $NODE_DIR"
	if [ -x "$NODE_DIR/bin/node" ] && [ "$("$NODE_DIR/bin/node" --version)" = "v$NODE_VERSION" ]; then
		echo "  already installed"
	else
		local base="https://nodejs.org/dist/v$NODE_VERSION"
		local file="node-v$NODE_VERSION-linux-$NODE_ARCH.tar.xz"
		local tmp
		tmp=$(mktemp -d)
		curl -fsSL --retry 3 -o "$tmp/SHASUMS256.txt" "$base/SHASUMS256.txt"
		curl -fsSL --retry 3 -o "$tmp/$file" "$base/$file"
		(cd "$tmp" && grep "  $file\$" SHASUMS256.txt | sha256sum -c -) || die "checksum mismatch for $file"
		rm -rf "/opt/node-v$NODE_VERSION"
		mkdir -p "/opt/node-v$NODE_VERSION"
		tar -xJf "$tmp/$file" -C "/opt/node-v$NODE_VERSION" --strip-components=1 --no-same-owner
		rm -rf "$tmp"
		ln -sfn "/opt/node-v$NODE_VERSION" "$NODE_DIR"
	fi
	ln -sf "$NODE_DIR/bin/node" /usr/local/bin/node
	export PATH="$NODE_DIR/bin:$PATH"
}

pnpm_install() {
	local pm version
	pm=$(node -p "require('$SRC/package.json').packageManager || ''")
	if [ -n "${PNPM_VERSION:-}" ]; then version=$PNPM_VERSION
	elif [[ "$pm" == pnpm@* ]]; then version=${pm#pnpm@}; version=${version%%+*}
	else version=$PNPM_DEFAULT; fi
	log "pnpm $version"
	export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
	if [ "$(pnpm --version 2>/dev/null || true)" = "$version" ]; then
		echo "  already active"
	elif command -v corepack >/dev/null; then
		corepack enable pnpm
		corepack install --global "pnpm@$version"
	else
		npm install --global "pnpm@$version"
	fi
	[ "$(pnpm --version)" = "$version" ] || die "pnpm $version did not activate (got $(pnpm --version))"
}

kiosk_user() {
	log "kiosk user"
	if ! id kiosk >/dev/null 2>&1; then
		useradd --system --user-group --home-dir /var/lib/kiosk --create-home \
			--shell /usr/sbin/nologin --comment "vending kiosk" kiosk
	fi
	local g
	for g in dialout video input render audio; do
		getent group "$g" >/dev/null && usermod -aG "$g" kiosk
	done
	id kiosk
}

stop_units() {
	# Stops the running units and adds them to WAS_ACTIVE (restarted at the end).
	local u running=()
	for u in "${UNITS[@]}"; do
		systemctl is-active --quiet "$u" && running+=("$u")
	done
	[ "${#running[@]}" -eq 0 ] && return
	systemctl stop "${running[@]}"
	WAS_ACTIVE+=("${running[@]}")
}

data_dir() {
	log "data in $DATA"
	mkdir -p "$DATA"
	if mountpoint -q "$DATA"; then
		echo "  $DATA is its own mount: $(findmnt -n -o SOURCE "$DATA")"
	elif mountpoint -q /home; then
		# /home is a separate partition: keep the data there and bind it to
		# $DATA, so it stays writable when the root is locked (kiosk-lock).
		if ! grep -Eq "^[^#]*[[:space:]]${DATA}[[:space:]]" /etc/fstab; then
			stop_units
			mkdir -p "$DATA_STORE"
			if [ -n "$(ls -A "$DATA")" ]; then
				echo "  moving existing data to $DATA_STORE"
				cp -a "$DATA/." "$DATA_STORE/"
				find "$DATA" -mindepth 1 -delete
			fi
			printf '%s %s none bind,x-systemd.requires-mounts-for=/home 0 0\n' "$DATA_STORE" "$DATA" >>/etc/fstab
			echo "  added bind mount $DATA_STORE -> $DATA to /etc/fstab"
			systemctl daemon-reload
		fi
		mountpoint -q "$DATA" || mount "$DATA"
		echo "  $DATA is bound from $DATA_STORE"
	else
		warn "$DATA is on the root filesystem: kiosk-lock (read-only root) will refuse to turn on.
Install Debian with a separate /home partition (or a partition for $DATA) to use it."
	fi
	chown kiosk:kiosk "$DATA"
	chmod 0750 "$DATA"
}

config() {
	log "config in $ETC"
	mkdir -p "$ETC"
	if [ -f "$ETC/kiosk.conf" ]; then
		echo "  keeping $ETC/kiosk.conf"
	else
		install -m 0644 "$SRC/os/files/kiosk.conf" "$ETC/kiosk.conf"
		echo "  wrote $ETC/kiosk.conf"
	fi
	if grep -Eq '^(STAFF_REMOTE|ADDRESS_HEADER)=' "$ETC/kiosk.conf"; then
		warn "STAFF_REMOTE/ADDRESS_HEADER in kiosk.conf are ignored on the kiosk (staff stays loopback-only)"
	fi
}

build() {
	log "build in $NEXT"
	rm -rf "$NEXT"
	mkdir -p "$NEXT"
	rsync -a --delete \
		--exclude=node_modules --exclude=/build --exclude=/data --exclude=/.svelte-kit \
		--exclude=/daemon/data --exclude=/daemon/dist --exclude=.git \
		--exclude=/graphify-out --exclude=.env --exclude='.env.*' \
		"$SRC/" "$NEXT/"
	# VERSION = "<short sha> <date>" for the stats report (rsync skips .git).
	if git -c safe.directory="$SRC" -C "$SRC" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
		git -c safe.directory="$SRC" -C "$SRC" log -1 --format='%h %cs' >"$NEXT/VERSION" 2>/dev/null \
			|| { rm -f "$NEXT/VERSION"; warn "could not read the git version of $SRC"; }
	fi
	(
		cd "$NEXT"
		export CI=true
		pnpm install --frozen-lockfile
		pnpm build
		pnpm --filter vend-daemon build
	)
	serialport_check
	chown -R root:root "$NEXT"
	chmod -R u+rwX,go+rX,go-w "$NEXT"
}

serialport_check() {
	# serialport ships prebuilt binaries for linux-x64/arm64; compile only if they do not load.
	if (cd "$NEXT/daemon" && node -e "import('serialport').then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1) })"); then
		echo "  serialport native binding loads"
		return
	fi
	warn "serialport prebuilt binding did not load; building it from source"
	local missing=() p
	for p in python3 make g++; do
		dpkg-query -W -f='${Status}' "$p" 2>/dev/null | grep -q 'install ok installed' || missing+=("$p")
	done
	if [ "${#missing[@]}" -gt 0 ]; then
		DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${missing[@]}"
	fi
	local dir gyp
	dir=$(cd "$NEXT/daemon" && node -e "
		const { createRequire } = require('node:module');
		const r = createRequire(require.resolve('serialport'));
		console.log(require('node:path').dirname(r.resolve('@serialport/bindings-cpp/package.json')));")
	gyp="$NODE_DIR/lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js"
	(cd "$dir" && node "$gyp" rebuild)
	(cd "$NEXT/daemon" && node -e "import('serialport').then(() => process.exit(0), () => process.exit(1))") \
		|| die "serialport still does not load after a source build"
}

swap_in() {
	log "switch to the new build"
	stop_units
	rm -rf "$PREV"
	[ ! -d "$APP" ] || mv "$APP" "$PREV"
	mv "$NEXT" "$APP"
	echo "  $APP is the new build (previous one, if any: $PREV)"
}

units_and_helpers() {
	log "systemd units and helper commands"
	local f
	# shellcheck disable=SC2094 # put reads the repo file and writes a different system path
	for f in "$APP"/os/systemd/*.service "$APP"/os/systemd/*.timer; do
		put "/etc/systemd/system/$(basename "$f")" 0644 <"$f" || true
	done
	put "$LIBEXEC/kiosk-session" 0755 <"$APP/os/files/kiosk-session" || true
	put "$LIBEXEC/kiosk-ui" 0755 <"$APP/os/files/kiosk-ui" || true
	# shellcheck disable=SC2094
	for f in "$APP"/os/bin/*; do
		put "/usr/local/sbin/$(basename "$f")" 0755 <"$f" || true
	done
	put /etc/chromium/policies/managed/vending-os.json 0644 <"$APP/os/files/chromium-policy.json" || true
	systemctl daemon-reload
	systemctl enable vend-daemon.service vending-os.service kiosk-ui.service
	# Stats report every 5 minutes (does nothing until STATS_URL/STATS_TOKEN are set).
	systemctl enable vending-report.timer
	systemctl set-default graphical.target
}

udev_rule() {
	log "udev rule for /dev/vmcu"
	/usr/local/sbin/vmcu-udev
}

lockdown() {
	log "lock-down: VTs, Ctrl+Alt+Del, SysRq, panic reboot, journald, watchdog"
	put /etc/systemd/logind.conf.d/90-vending-os.conf 0644 <<'EOF' || true
# vending-os: no gettys on other VTs, none reserved (Cage also blocks VT switching).
[Login]
NAutoVTs=0
ReserveVT=0
EOF
	systemctl mask ctrl-alt-del.target
	if put /etc/sysctl.d/90-vending-os.conf 0644 <<'EOF'; then
# vending-os: no magic SysRq from the keyboard; reboot 10 s after a kernel panic.
kernel.sysrq = 0
kernel.panic = 10
EOF
		sysctl -q -p /etc/sysctl.d/90-vending-os.conf
	fi
	mkdir -p /var/log/journal
	if put /etc/systemd/journald.conf.d/90-vending-os.conf 0644 <<'EOF'; then
# vending-os: keep logs across reboots, at most 200 MB.
[Journal]
Storage=persistent
SystemMaxUse=200M
EOF
		systemd-tmpfiles --create --prefix /var/log/journal
		systemctl restart systemd-journald
	fi
	# kiosk-lock: overlayroot remounts the overlay read-only when the kernel
	# command line has "ro" (GRUB always adds it) and leaves the flip to rw to
	# systemd-remount-fs. That runs "mount -o remount /", which merges the fstab
	# options for / (lowerdir=, upperdir=); overlayfs refuses any change to those
	# ("No changes allowed in reconfigure"), so / stayed read-only. When / is an
	# overlay, flip only the rw flag; otherwise run the stock remount.
	if put /etc/systemd/system/systemd-remount-fs.service.d/90-vending-os-overlayroot.conf 0644 <<'EOF'; then
# vending-os (kiosk-lock): make the overlayroot root writable (writes go to RAM).
[Service]
ExecStart=
ExecStart=/bin/sh -c 'if [ "$$(findmnt -n -o FSTYPE /)" = overlay ]; then exec mount --options-source=disable -o remount,rw /; fi; exec /usr/lib/systemd/systemd-remount-fs'
EOF
		systemctl daemon-reload
	fi
	put /etc/systemd/system.conf.d/90-vending-os-watchdog.conf 0644 <<'EOF' || true
# vending-os: systemd pets the hardware watchdog; a hung system resets itself.
# Takes effect at the next boot. No watchdog device = ignored.
[Manager]
RuntimeWatchdogSec=30s
RebootWatchdogSec=2min
EOF
}

grub() {
	log "GRUB: quiet boot, no console blanking"
	if [ ! -f /etc/default/grub ] || ! command -v update-grub >/dev/null; then
		echo "  no GRUB found; set 'quiet splash consoleblank=0' in your boot loader by hand"
		return
	fi
	if put /etc/default/grub.d/90-vending-os.cfg 0644 <<'EOF'; then
# vending-os: quiet boot, never blank the console. The menu is hidden:
# press Esc (or hold Shift) during the 3 s timeout to show it.
GRUB_CMDLINE_LINUX_DEFAULT="quiet splash loglevel=3 consoleblank=0"
GRUB_TIMEOUT_STYLE=hidden
GRUB_TIMEOUT=3
EOF
		update-grub
	fi
}

tailscale_install() {
	log "Tailscale (remote SSH from your phone or laptop)"
	if [ "${TAILSCALE:-1}" = 0 ]; then
		echo "  skipped (TAILSCALE=0)"
		return
	fi
	if ! command -v tailscale >/dev/null; then
		curl -fsSL --retry 3 https://pkgs.tailscale.com/stable/debian/trixie.noarmor.gpg \
			-o /usr/share/keyrings/tailscale-archive-keyring.gpg
		curl -fsSL --retry 3 https://pkgs.tailscale.com/stable/debian/trixie.tailscale-keyring.list \
			-o /etc/apt/sources.list.d/tailscale.list
		apt-get update
		DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends tailscale
	fi
	systemctl enable --now tailscaled.service
	if tailscale status >/dev/null 2>&1; then
		echo "  logged in: $(tailscale ip -4 2>/dev/null | head -n1)"
	elif [ -n "${TS_AUTHKEY:-}" ]; then
		tailscale up --ssh --auth-key="$TS_AUTHKEY" --hostname="$(hostname)" \
			|| warn "tailscale up failed; log in later with: tailscale up --ssh"
	else
		echo "  installed, not logged in yet: run 'tailscale up --ssh' and open the link it prints"
	fi
}

start_units() {
	log "start services"
	systemctl restart vend-daemon.service vending-os.service
	systemctl start vending-report.timer
	local u
	for u in "${WAS_ACTIVE[@]}"; do
		[ "$u" != kiosk-ui ] || systemctl restart kiosk-ui.service
	done
	systemctl --no-pager --lines=0 status vend-daemon.service vending-os.service || true
}

summary() {
	cat <<EOF

vending-os is installed.
  app:      $APP (previous build: $PREV)
  data:     $DATA
  config:   $ETC/kiosk.conf   (VMCU_PORT=$(sed -n 's/^VMCU_PORT=//p' "$ETC/kiosk.conf"))
  helpers:  kiosk-lock, vmcu-flash, vmcu-udev, vending-os-update  (in /usr/local/sbin)

Next:
  1. Reboot: systemctl reboot   (the kiosk screen starts on tty1)
  2. First owner PIN:
       cd $APP && runuser -u kiosk -- env KIOSK_DB=$DATA/kiosk.db node scripts/staff.mjs add --name "Owner" --role owner
  3. Plug in the vmcu board, check: vmcu-udev --list; flash if needed: sudo vmcu-flash <folder>
  4. Remote access: tailscale up --ssh   (skip if already logged in; see os/README.md)
  5. When everything works: sudo kiosk-lock on && sudo systemctl reboot
EOF
}

WAS_ACTIVE=()
preflight
packages
node_install
pnpm_install
kiosk_user
config
data_dir
build
swap_in
units_and_helpers
udev_rule
lockdown
grub
tailscale_install
start_units
summary
