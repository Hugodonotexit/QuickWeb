#!/usr/bin/env bash
# Run:  sudo ADMIN=<number of a Zetalon account> bash install.sh      (safe to run again, also for a new version)
# ~/dev.zetalon.com/deploy/install.sh does this, for both stores and their dashboard. ADMIN is only needed the first time.
# Sets up QuickWeb's extension store: a user, a database and a service of its own, and nginx. Doesn't touch the sync service.
set -euo pipefail
[ "$(id -u)" -eq 0 ] && [ -n "${SUDO_USER:-}" ] || { echo "Run with sudo from your normal user." >&2; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)" NAME=quickweb-store APP=/opt/quickweb-store STORE=/srv/quickweb-store/store ENV=/etc/quickweb-store.env
SITE="$(getent passwd "$SUDO_USER" | cut -d: -f6)/quickweb.zetalon.com/deploy/quickweb.conf"
FILES="catalog.json crx.mjs github.mjs site.mjs updates.mjs server/server.mjs server/door.mjs server/extensions.mjs server/shelf.mjs server/copies.mjs"
for f in $FILES web server/package.json server/package-lock.json server/$NAME.service server/$NAME.socket; do [ -e "$SRC/$f" ] || { echo "$SRC/$f is missing." >&2; exit 1; }; done
grep -q 'https://dev.zetalon.com/' "$SITE" || { echo "$SITE is an old version." >&2; exit 1; }
/usr/bin/node -e 'process.exit(process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || { echo "Needs /usr/bin/node 22 or later." >&2; exit 1; }
[[ "${ADMIN:-}" =~ ^[1-9][0-9]*$ ]] || { [ -z "${ADMIN:-}" ] && grep -q '^ADMINS=[1-9]' "$ENV" 2> /dev/null; } || { echo "Say who the store's owner is: ADMIN=<number of the Zetalon account>" >&2; exit 1; }
pg() { (cd / && sudo -u postgres psql -XqAt -v ON_ERROR_STOP=1 "$@"); }

echo "==> QuickWeb's store: libraries"
# As you, not as root. The lock file says which files they have to be.
sudo -u "$SUDO_USER" -H npm ci --prefix "$SRC/server" --ignore-scripts --omit=optional --no-audit --no-fund

echo "==> QuickWeb's store: user and folders"
getent group zetalon-dev > /dev/null || groupadd --system zetalon-dev
getent passwd $NAME > /dev/null || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin $NAME
install -d -o root -g root -m 0755 "$(dirname "$STORE")"
install -d -o $NAME -g $NAME -m 0755 "$STORE"
# Nobody else writes to the website any more.
chown -Rh $NAME:$NAME "$STORE"
chmod -R u=rwX,go=rX "$STORE"
[ -f "$ENV" ] || install -m 0600 /dev/null "$ENV"
if [ -n "${ADMIN:-}" ]; then sed -i '/^ADMINS=/d' "$ENV"; echo "ADMINS=$ADMIN" >> "$ENV"; fi

echo "==> QuickWeb's store: database"
# The service comes in as the user of the same name, through PostgreSQL's socket, so there is no password.
[ "$(pg -c "SELECT 1 FROM pg_roles WHERE rolname = '$NAME'")" = 1 ] || pg -c "CREATE ROLE \"$NAME\" LOGIN CONNECTION LIMIT 10"
[ "$(pg -c "SELECT 1 FROM pg_database WHERE datname = 'quickweb_store'")" = 1 ] || pg -c "CREATE DATABASE quickweb_store OWNER \"$NAME\" TEMPLATE template0 ENCODING 'UTF8' LOCALE 'C'"
pg -c "REVOKE ALL ON DATABASE quickweb_store FROM PUBLIC"

echo "==> QuickWeb's store: service"
rm -rf "$APP.new"
for f in $FILES; do install -D -o root -g root -m 0644 "$SRC/$f" "$APP.new/$f"; done
cp -r --no-preserve=mode,ownership "$SRC/web" "$APP.new/web"
cp -r --no-preserve=mode,ownership "$SRC/server/node_modules" "$APP.new/server/node_modules"
chmod -R u=rwX,go=rX "$APP.new"
systemctl stop $NAME 2> /dev/null || true
rm -rf "$APP"
mv "$APP.new" "$APP"
for type in service socket; do install -m 0644 "$SRC/server/$NAME.$type" /etc/systemd/system/$NAME.$type; done
systemctl daemon-reload
systemctl enable --quiet $NAME.socket $NAME.service
systemctl restart $NAME.socket
systemctl restart $NAME.service
# It wants to know who is asking, so it works.
up() { [ "$(curl -s -m 2 -o /dev/null -w '%{http_code}' --unix-socket /run/$NAME.sock http://door/mine)" = 401 ]; }
for _ in $(seq 20); do up && break; sleep 0.5; done
up || { journalctl -u $NAME -n 20 --no-pager; echo "The service doesn't start. nginx is as it was." >&2; exit 1; }
for _ in $(seq 60); do [ -s "$STORE/list.txt" ] && break; sleep 1; done

echo "==> QuickWeb's store: nginx"
CONF=/etc/nginx/conf.d/quickweb.conf
OLD=$(mktemp); cp "$CONF" "$OLD"
install -m 0644 "$SITE" "$CONF"
if ! nginx -t; then
  cat "$OLD" > "$CONF"
  echo "nginx refused the new configuration, so the old one is back." >&2; exit 1
fi
rm -f "$OLD"
systemctl reload nginx

# What did this until 0.3.2. Its database only goes if nobody has sent anything.
WAS=quickweb-developers
if [ -e /etc/systemd/system/$WAS.service ]; then
  echo "==> QuickWeb's store: the old service goes"
  systemctl disable --quiet --now $WAS || true
  rm -f /etc/systemd/system/$WAS.service
  systemctl daemon-reload
  rm -rf /opt/$WAS
  if [ "$(pg -c "SELECT 1 FROM pg_database WHERE datname = 'quickweb_developers'")" = 1 ]; then
    if [ "$(pg -d quickweb_developers -c 'SELECT count(*) FROM extensions' || echo unknown)" = 0 ]; then
      pg -c 'DROP DATABASE quickweb_developers'
      pg -c "DROP ROLE IF EXISTS \"$WAS\""
    else
      echo "The database quickweb_developers isn't empty, so it stays."
    fi
  fi
  ! getent passwd $WAS > /dev/null || userdel $WAS
  ! getent group $WAS > /dev/null || groupdel $WAS
fi
echo "QuickWeb's store is ready. Its list has this key: $(cat "$STORE/list-key.txt")"
