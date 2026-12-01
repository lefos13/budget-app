#!/usr/bin/env bash
: <<'COMMENT'
Activates an already-extracted release on the droplet. CI builds everything (Next standalone
server, static assets, a pinned Prisma CLI for migrations, the plain-Node domain-date
normaliser), so the host only backs up the SQLite file, applies migrations, normalises legacy
domain dates, swaps the `current` symlink and reloads PM2.

Layout under APP_ROOT (default /root/budget-app):
  releases/<id>/           one directory per deploy, newest KEEP_RELEASES kept
  current -> releases/<id>  what PM2 runs
  shared/.env.production    app runtime config (AUTH_SECRET, DATABASE_URL, PORT, HOSTNAME, PUBLIC_BASE_URL, WEBAUTHN_*, overrides)
  shared/data/              SQLite database (outside releases, survives deploys)
  shared/backups/           pre-migration DB copies, newest KEEP_BACKUPS kept

SHARED_ENV_FILE (default /root/shared/.env.production) holds droplet-wide mail settings
(EMAIL_PROVIDER, GMAIL_*, EMAIL_FROM, EMAIL_REPLY_TO). It is loaded first and the app file
overrides it, the same order deploy/ecosystem.config.cjs uses at runtime.

Usage: deploy-release.sh <release-dir>
COMMENT
set -euo pipefail

RELEASE_DIR="$(cd "$1" && pwd)"
APP_ROOT="${APP_ROOT:-/root/budget-app}"
ENV_FILE="$APP_ROOT/shared/.env.production"
SHARED_ENV_FILE="${SHARED_ENV_FILE:-/root/shared/.env.production}"
KEEP_RELEASES="${KEEP_RELEASES:-3}"
KEEP_BACKUPS="${KEEP_BACKUPS:-10}"
export APP_ROOT SHARED_ENV_FILE

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE" >&2
  exit 1
fi
set -a
if [[ -f "$SHARED_ENV_FILE" ]]; then
  # shellcheck source=/dev/null
  . "$SHARED_ENV_FILE"
fi
# shellcheck source=/dev/null
. "$ENV_FILE"
set +a

if [[ -z "${AUTH_SECRET:-}" || ${#AUTH_SECRET} -lt 32 ]]; then
  echo "AUTH_SECRET in $ENV_FILE must be at least 32 characters." >&2
  exit 1
fi
# Absolute file: URL only, so the database can never land inside a release that gets pruned.
if [[ "${DATABASE_URL:-}" != file:/* ]]; then
  echo "DATABASE_URL in $ENV_FILE must be an absolute file: URL (got '${DATABASE_URL:-}')." >&2
  exit 1
fi

if [[ -z "${PUBLIC_BASE_URL:-}" || "${PUBLIC_BASE_URL}" != https://* ]]; then
  echo "PUBLIC_BASE_URL in $ENV_FILE must be set and start with https:// (got '${PUBLIC_BASE_URL:-}')." >&2
  exit 1
fi

if [[ -n "${WEBAUTHN_ORIGIN:-}" && "${WEBAUTHN_ORIGIN}" != https://* ]]; then
  echo "WEBAUTHN_ORIGIN in $ENV_FILE must start with https:// (got '${WEBAUTHN_ORIGIN}')." >&2
  exit 1
fi

if [[ -n "${WEBAUTHN_RP_ID:-}" ]]; then
  RP_HOST="${WEBAUTHN_ORIGIN:-$PUBLIC_BASE_URL}"
  RP_HOST="${RP_HOST#https://}"
  RP_HOST="${RP_HOST%%[:/]*}"
  if [[ "$RP_HOST" != "$WEBAUTHN_RP_ID" && "$RP_HOST" != *."$WEBAUTHN_RP_ID" ]]; then
    echo "WEBAUTHN_RP_ID in $ENV_FILE ('${WEBAUTHN_RP_ID}') does not match host '${RP_HOST}' (host must equal or end with .${WEBAUTHN_RP_ID})." >&2
    exit 1
  fi
fi

DELIVERY_DISABLED=0
case "${EMAIL_DELIVERY_ENABLED:-}" in
  [Ff][Aa][Ll][Ss][Ee]|0|[Nn][Oo]) DELIVERY_DISABLED=1 ;;
esac

if [[ "$DELIVERY_DISABLED" -eq 0 ]]; then
  if [[ -z "${EMAIL_FROM:-}" ]]; then
    echo "EMAIL_FROM in $ENV_FILE must be set." >&2
    exit 1
  fi

  EMAIL_PROV="${EMAIL_PROVIDER:-smtp}"
  case "$EMAIL_PROV" in
    gmail)
      if [[ -z "${GMAIL_USER:-}" ]]; then
        echo "GMAIL_USER in $ENV_FILE must be set when EMAIL_PROVIDER=gmail." >&2
        exit 1
      fi
      if [[ -z "${GMAIL_APP_PASSWORD:-}" ]] && [[ -z "${GMAIL_CLIENT_ID:-}" || -z "${GMAIL_CLIENT_SECRET:-}" || -z "${GMAIL_REFRESH_TOKEN:-}" ]]; then
        echo "EMAIL_PROVIDER=gmail in $ENV_FILE requires GMAIL_APP_PASSWORD or (GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN)." >&2
        exit 1
      fi
      ;;
    smtp)
      if [[ -z "${SMTP_HOST:-}" || -z "${SMTP_PORT:-}" ]]; then
        echo "EMAIL_PROVIDER=smtp in $ENV_FILE requires SMTP_HOST and SMTP_PORT." >&2
        exit 1
      fi
      ;;
    *)
      echo "Unknown EMAIL_PROVIDER '$EMAIL_PROV' in $ENV_FILE (expected gmail or smtp)." >&2
      exit 1
      ;;
  esac
fi

DB_FILE="${DATABASE_URL#file:}"
mkdir -p "$(dirname "$DB_FILE")" "$APP_ROOT/shared/backups"

test -f "$RELEASE_DIR/server.js"
test -d "$RELEASE_DIR/.next/static"
test -x "$RELEASE_DIR/migrator/node_modules/.bin/prisma"

if [[ -f "$DB_FILE" ]]; then
  BACKUP="$APP_ROOT/shared/backups/$(basename "$DB_FILE" .db)-$(date -u +%Y%m%dT%H%M%SZ).db"
  cp -p "$DB_FILE" "$BACKUP"
  echo "Backed up database to $BACKUP"
  # shellcheck disable=SC2012 # backup names are ours: <db>-<UTC timestamp>.db
  ls -1t "$APP_ROOT/shared/backups/"*.db | tail -n +"$((KEEP_BACKUPS + 1))" | xargs -r rm -f
fi

# Schema migrations are strictly additive; applied before swapping symlink and reloading PM2.
nice -n 10 "$RELEASE_DIR/migrator/node_modules/.bin/prisma" migrate deploy --schema "$RELEASE_DIR/prisma/schema.prisma"

# Domain dates are calendar dates stored at UTC midnight. Rewrite any legacy local-midnight row to
# its Europe/Athens day (idempotent, logs per-table counts). Runs after the schema is current and
# before the swap, so a failure aborts the deploy with the old release still live. The whole step is
# one transaction: the database is either fully normalised or left exactly as it was.
NODE_ENV=production node "$RELEASE_DIR/deploy/normalize-domain-dates.mjs"

# Subscriptions settled before they created expenses get their one linked expense now, so the
# Expenses list explains every euro (idempotent, logs per-wallet before/after month figures and
# aborts if a month's used budget would change). Runs after the date normalisation and the
# pre-migration backup, before the swap. One transaction: a mid-run failure leaves no partial rows.
# Remaining window: between this commit and the symlink swap below (seconds) the old release is still
# live and counts paid subscriptions separately, so a crash right there would double-count until the
# release is re-run (or the pre-migration backup in shared/backups/ is restored).
NODE_ENV=production node "$RELEASE_DIR/deploy/backfill-subscription-expenses.mjs"

# The app runs as `apps` (see ecosystem.config.cjs); keep the database it writes owned by that user,
# including a file migrate just created on a first deploy.
chown -R apps:apps "$(dirname "$DB_FILE")"

# Atomic swap: rename a fresh symlink over the old one.
ln -sfn "$RELEASE_DIR" "$APP_ROOT/current.next"
mv -T "$APP_ROOT/current.next" "$APP_ROOT/current"

pm2 startOrReload "$RELEASE_DIR/deploy/ecosystem.config.cjs" --update-env
pm2 save

HEALTH_URL="http://${HOSTNAME:-127.0.0.1}:${PORT}/login"
for attempt in $(seq 1 20); do
  if curl -fsS -o /dev/null "$HEALTH_URL"; then
    echo "Health check passed: $HEALTH_URL"
    break
  fi
  if [[ "$attempt" -eq 20 ]]; then
    echo "Health check failed: $HEALTH_URL" >&2
    pm2 logs budget-app --lines 80 --nostream || true
    exit 1
  fi
  sleep 2
done

CURRENT_TARGET="$(readlink -f "$APP_ROOT/current")"
# shellcheck disable=SC2012 # release dirs are ours: <UTC timestamp>-<sha>/
for old in $(ls -1dt "$APP_ROOT/releases/"*/ | tail -n +"$((KEEP_RELEASES + 1))"); do
  if [[ "$(readlink -f "$old")" != "$CURRENT_TARGET" ]]; then
    nice -n 19 ionice -c 3 rm -rf "$old"
  fi
done

echo "budget-app release $(basename "$RELEASE_DIR") is live"
