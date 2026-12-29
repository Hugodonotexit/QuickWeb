#!/usr/bin/env bash
# Run:  sudo bash ~/quickweb-developers/server/install.sh      (safe to run again, also for a new version)
# Sets up https://quickweb.zetalon.com/store/developers/: a user and a service of its own, and nginx, which leads there.
# Doesn't touch or restart the sync service.
set -euo pipefail
[ "$(id -u)" -eq 0 ] && [ -n "${SUDO_USER:-}" ] || { echo "Run with sudo from your normal user." >&2; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)" APP=/opt/quickweb-developers NAME=quickweb-developers
SITE="$(getent passwd "$SUDO_USER" | cut -d: -f6)/quickweb.zetalon.com/deploy/quickweb.conf"
FILES="crx.mjs github.mjs site.mjs server/server.mjs server/pages.mjs"
for f in $FILES server/$NAME.service; do [ -f "$SRC/$f" ] || { echo "$SRC/$f is missing." >&2; exit 1; }; done
grep -q 'location ^~ /store/developers/' "$SITE" || { echo "$SITE doesn't lead to the service." >&2; exit 1; }
/usr/bin/node -e 'process.exit(process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || { echo "Needs /usr/bin/node 22 or later." >&2; exit 1; }

echo "==> user"
getent passwd $NAME > /dev/null || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin $NAME
# Lets store.mjs talk to the service over ssh.
usermod -aG $NAME "$SUDO_USER"

echo "==> service"
for f in $FILES; do install -D -o root -g root -m 0644 "$SRC/$f" "$APP/$f"; done
install -m 0644 "$SRC/server/$NAME.service" /etc/systemd/system/$NAME.service
systemctl daemon-reload
systemctl enable --quiet $NAME
systemctl restart $NAME
for i in $(seq 20); do curl -fsS -m 2 http://127.0.0.1:3210/healthz > /dev/null 2>&1 && break; sleep 0.5; done
curl -fsS -m 2 http://127.0.0.1:3210/healthz > /dev/null || { journalctl -u $NAME -n 20 --no-pager; echo "The service doesn't start. nginx is as it was." >&2; exit 1; }

echo "==> nginx"
CONF=/etc/nginx/conf.d/quickweb.conf
OLD=$(mktemp); cp "$CONF" "$OLD"
install -m 0644 "$SITE" "$CONF"
if ! nginx -t; then
  cat "$OLD" > "$CONF"
  echo "nginx refused the new configuration, so the old one is back." >&2; exit 1
fi
rm -f "$OLD"
systemctl reload nginx
echo "Done: https://quickweb.zetalon.com/store/developers/"
