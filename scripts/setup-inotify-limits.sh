#!/usr/bin/env bash
# Raise the inotify budget Metro needs, persistently.
#
# Why: Linux gives every user ONE shared pool of inotify watches
# (fs.inotify.max_user_watches, 65536 on a stock Ubuntu). Metro's file map
# spends one watch per directory it crawls, and every other daemon on the
# machine (VS Code's fileWatcher, docker, desktop indexers) spends from the
# same pool. When the pool empties, `expo start` / `pnpm --filter
# @choply/mobile start` dies with:
#
#   Error: ENOSPC: System limit for number of file watchers reached
#
# Default limits are low for a monorepo with a hoisted node_modules. This
# writes /etc/sysctl.d/99-inotify-limits.conf so the new values survive
# reboots, then applies them immediately.
#
# Usage:  bash scripts/setup-inotify-limits.sh [max_watches] [max_instances]
#         defaults: 524288 watches, 1024 instances

set -euo pipefail

WATCHES="${1:-524288}"
INSTANCES="${2:-1024}"
CONF="/etc/sysctl.d/99-inotify-limits.conf"

if [ "$(uname -s)" != "Linux" ]; then
  echo "Not Linux — no inotify budget to raise. Nothing to do."
  exit 0
fi

echo "Current limits:"
echo "  fs.inotify.max_user_watches  = $(cat /proc/sys/fs/inotify/max_user_watches)"
echo "  fs.inotify.max_user_instances = $(cat /proc/sys/fs/inotify/max_user_instances)"

if ! sudo -n true 2>/dev/null; then
  cat <<'MSG'
This script needs sudo to write the sysctl and will prompt for your password.
MSG
fi

echo
echo "Writing $CONF ..."
sudo tee "$CONF" > /dev/null <<EOF
# Raised for Metro / Expo dev server (one inotify watch per crawled directory).
# Managed by scripts/setup-inotify-limits.sh — safe to edit by hand.
fs.inotify.max_user_watches = $WATCHES
fs.inotify.max_user_instances = $INSTANCES
EOF

echo "Applying now ..."
sudo sysctl --load="$CONF"

echo
echo "New limits:"
echo "  fs.inotify.max_user_watches  = $(cat /proc/sys/fs/inotify/max_user_watches)"
echo "  fs.inotify.max_user_instances = $(cat /proc/sys/fs/inotify/max_user_instances)"
echo
echo "Done — restart 'pnpm --filter @choply/mobile start' if it was already running."
echo "(No sudo? Install Watchman instead: sudo apt install watchman)"