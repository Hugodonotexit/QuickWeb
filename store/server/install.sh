#!/usr/bin/env bash
# Run:  sudo bash ~/quickweb-developers/server/install.sh      (safe to run again, also for a new version)
# Sets up https://quickweb.zetalon.com/store/developers/: a user, a database and a service of its own, and nginx, which leads
# there. A second user gets the new versions of extensions from GitHub into the store, once a day. Doesn't touch or restart the sync service. People sign in at https://zetalon.com/account/, so that has to be there first.
set -euo pipefail
[ "$(id -u)" -eq 0 ] && [ -n "${SUDO_USER:-}" ] || { echo "Run with sudo from your normal user." >&2; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)" APP=/opt/quickweb-developers NAME=quickweb-developers
UPDATES=quickweb-store-updates KEEPER=quickweb-store STORE=/srv/quickweb-store/store STATE=/var/lib/quickweb-store
SITE="$(getent passwd "$SUDO_USER" | cut -d: -f6)/quickweb.zetalon.com/deploy/quickweb.conf"
FILES="crx.mjs github.mjs site.mjs updates.mjs server/server.mjs server/pages.mjs server/update.mjs"
for f in $FILES server/package.json server/package-lock.json server/$NAME.service server/$UPDATES.service server/$UPDATES.timer server/$UPDATES.path; do [ -f "$SRC/$f" ] || { echo "$SRC/$f is missing." >&2; exit 1; }; done
[ -d "$STORE/files" ] || { echo "$STORE is missing. Publish the store first." >&2; exit 1; }
grep -q 'location ^~ /store/developers/' "$SITE" || { echo "$SITE doesn't lead to the service." >&2; exit 1; }
/usr/bin/node -e 'process.exit(process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || { echo "Needs /usr/bin/node 22 or later." >&2; exit 1; }
[ "$(curl -s -m 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/account/userinfo)" = 401 ] || { echo "zetalon.com has no accounts yet. Update it first." >&2; exit 1; }
pg() { (cd / && sudo -u postgres psql -XqAt -v ON_ERROR_STOP=1 "$@"); }

echo "==> libraries"
# As you, not as root. The lock file says which files they have to be.
sudo -u "$SUDO_USER" -H npm ci --prefix "$SRC/server" --ignore-scripts --omit=optional --no-audit --no-fund

echo "==> user"
getent passwd $NAME > /dev/null || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin $NAME
# Lets store.mjs talk to the service over ssh.
usermod -aG $NAME "$SUDO_USER"
# Has the keys of the extensions, so the website doesn't run as this user. store.mjs can leave keys in the inbox, but not read them.
getent passwd $KEEPER > /dev/null || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin $KEEPER
usermod -aG $KEEPER "$SUDO_USER"
install -d -o $KEEPER -g $KEEPER -m 0750 "$STATE"
install -d -o $KEEPER -g $KEEPER -m 0700 "$STATE/keys" "$STATE/packages"
install -d -o $KEEPER -g $KEEPER -m 2730 "$STATE/inbox"
# Both write to the store.
chgrp $KEEPER "$STORE" "$STORE/files"
chmod 2775 "$STORE" "$STORE/files"

echo "==> database"
# The service comes in as the user of the same name, through PostgreSQL's socket, so there is no password.
[ "$(pg -c "SELECT 1 FROM pg_roles WHERE rolname = '$NAME'")" = 1 ] || pg -c "CREATE ROLE \"$NAME\" LOGIN CONNECTION LIMIT 10"
[ "$(pg -c "SELECT 1 FROM pg_database WHERE datname = 'quickweb_developers'")" = 1 ] || pg -c "CREATE DATABASE quickweb_developers OWNER \"$NAME\" TEMPLATE template0 ENCODING 'UTF8' LOCALE 'C'"
pg -c "REVOKE ALL ON DATABASE quickweb_developers FROM PUBLIC"

echo "==> service"
for f in $FILES; do install -D -o root -g root -m 0644 "$SRC/$f" "$APP/$f"; done
rm -rf "$APP/server/node_modules"
cp -r --no-preserve=mode,ownership "$SRC/server/node_modules" "$APP/server/node_modules"
chmod -R u=rwX,go=rX "$APP"
install -m 0644 "$SRC/server/$NAME.service" /etc/systemd/system/$NAME.service
for type in service timer path; do install -m 0644 "$SRC/server/$UPDATES.$type" /etc/systemd/system/$UPDATES.$type; done
systemctl daemon-reload
systemctl enable --quiet $NAME
systemctl restart $NAME
for i in $(seq 20); do curl -fsS -m 2 http://127.0.0.1:3210/healthz > /dev/null 2>&1 && break; sleep 0.5; done
curl -fsS -m 2 http://127.0.0.1:3210/healthz > /dev/null || { journalctl -u $NAME -n 20 --no-pager; echo "The service doesn't start. nginx is as it was." >&2; exit 1; }

echo "==> updates"
systemctl enable --quiet --now $UPDATES.timer $UPDATES.path
systemctl start $UPDATES.service || { journalctl -u $UPDATES -n 20 --no-pager; echo "The updates don't work. The website isn't affected." >&2; exit 1; }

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
