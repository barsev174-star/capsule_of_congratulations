#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$ROOT_DIR/backups}"
ENV_FILE="${PROD_ENV_FILE:-$ROOT_DIR/.env.production}"
COMPOSE_FILE="${COMPOSE_FILE:-$ROOT_DIR/docker-compose.prod.yml}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
compose=(docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE")

# Take the deploy lock before stopping the application's only writer.
source "$ROOT_DIR/infra/scripts/cleanup-web-images.sh"
web_lock
web_image=$(web_image_id "$WEB_CURRENT_REF")
web_assert_running "$web_image"
[[ "$RETENTION_DAYS" =~ ^[1-9][0-9]?$ ]] || { echo "Invalid RETENTION_DAYS" >&2; exit 1; }

umask 077
daily="$BACKUP_DIR/daily"
mkdir -p "$daily"
if [[ $EUID -eq 0 ]]; then
  chown --reference="$ROOT_DIR" "$daily"
fi
chmod 0700 "$daily"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
staging=$(mktemp -d "$daily/.partial-$stamp.XXXXXX")
restart=false
cleanup() {
  local status=$?
  trap - EXIT
  if $restart && ! "${compose[@]}" start web; then
    echo "URGENT: could not restart the existing web container" >&2
    status=1
  fi
  if [[ -d "$staging" ]]; then
    rm -f -- "$staging"/{postgres.sql.gz,uploads.tar.gz,link-secrets.env,SHA256SUMS,release.txt,latest}
    rmdir -- "$staging"
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Copy only the keys that let the restored service recreate already issued links.
# Their values are written directly to this restricted file.
"${compose[@]}" exec -T web node -e '
  for (const key of ["PERSONAL_GIFT_TOKEN_SECRET", "PUBLIC_SHARE_TOKEN_SECRET"]) {
    const value = process.env[key];
    if (!value || /[\r\n]/.test(value)) throw new Error("Missing or invalid recovery key: " + key);
    process.stdout.write(key + "=" + value + "\n");
  }
' > "$staging/link-secrets.env"
printf 'git=%s
image=%s
started_utc=%s
' "$(git -C "$ROOT_DIR" rev-parse HEAD)" "$web_image" "$stamp" > "$staging/release.txt"

echo "Stopping web briefly for a consistent PostgreSQL and media snapshot."
restart=true
"${compose[@]}" stop -t 25 web
bash "$ROOT_DIR/infra/scripts/backup-postgres.sh" "$staging/postgres.sql.gz"
bash "$ROOT_DIR/infra/scripts/backup-uploads.sh" "$staging/uploads.tar.gz"
"${compose[@]}" start web
restart=false

gzip -t "$staging/postgres.sql.gz"
tar -tzf "$staging/uploads.tar.gz" >/dev/null
(
  cd "$staging"
  sha256sum postgres.sql.gz uploads.tar.gz link-secrets.env release.txt > SHA256SUMS
  sha256sum -c SHA256SUMS
)
# Docker start returns before Next.js has finished its startup and migrations.
ready=false
for attempt in {1..30}; do
  if "${compose[@]}" exec -T web wget -T 2 -qO /dev/null http://127.0.0.1:3000/api/health; then
    ready=true
    break
  fi
  sleep 3
done
$ready || { echo "URGENT: web did not become ready after backup" >&2; exit 1; }
if [[ "${RUN_HEALTHCHECK_AFTER_BACKUP:-0}" == 1 ]]; then
  bash "$ROOT_DIR/infra/scripts/check-production-health.sh"
fi

# The existing scheduler runs as root. The deploy operator also checks the snapshot.
if [[ $EUID -eq 0 ]]; then
  chown --reference="$daily" "$staging" "$staging"/{postgres.sql.gz,uploads.tar.gz,link-secrets.env,SHA256SUMS,release.txt}
fi

# Advance one pointer for the complete pair only after both archives validate.
ln -s "$stamp" "$staging/latest"
mv -T -- "$staging" "$daily/$stamp"
staging="$daily/$stamp"
mv -Tf -- "$staging/latest" "$daily/latest"
staging=""

read -r free_kib used_percent < <(df -Pk "$ROOT_DIR" | awk 'NR==2 {gsub(/%/,"",$5);print $4,$5}')
"${compose[@]}" exec -T postgres sh -c 'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<SQL
INSERT INTO gift_resource_status(singleton,checked_at,free_kib,used_percent,backup_at)
VALUES(true,now(),$free_kib,$used_percent,now()) ON CONFLICT(singleton) DO UPDATE
SET checked_at=now(),free_kib=excluded.free_kib,used_percent=excluded.used_percent,backup_at=now();
SQL
echo "Nightly backup job completed: $daily/$stamp"
RETENTION_DAYS="$RETENTION_DAYS" BACKUP_DIR="$BACKUP_DIR" bash "$ROOT_DIR/infra/scripts/cleanup-old-backups.sh"
