#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$ROOT_DIR/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
[[ "$RETENTION_DAYS" =~ ^[1-9][0-9]?$ ]] || { echo "Invalid RETENTION_DAYS" >&2; exit 1; }
[[ -d "$BACKUP_DIR" ]] || exit 0

latest=$(readlink "$BACKUP_DIR/daily/latest" 2>/dev/null || true)
if [[ -d "$BACKUP_DIR/daily" ]]; then
  while IFS= read -r -d '' directory; do
    name=${directory##*/}
    [[ "$name" =~ ^[0-9]{8}T[0-9]{6}Z$ && "$name" != "$latest" ]] || continue
    echo "Rotating daily backup: $name"
    rm -f -- "$directory"/{postgres.sql.gz,uploads.tar.gz,link-secrets.env,release.txt,SHA256SUMS}
    rmdir -- "$directory"
  done < <(find "$BACKUP_DIR/daily" -mindepth 1 -maxdepth 1 -type d -mmin "+$((RETENTION_DAYS*1440))" -print0)
fi

# Legacy rotation applies only to the old nightly filename convention at the root.
find "$BACKUP_DIR" -maxdepth 1 -regextype posix-extended -type f -mmin "+$((RETENTION_DAYS*1440))"   -regex '.*/(postgres-[0-9]{8}-[0-9]{6}\.sql\.gz|uploads-[0-9]{8}-[0-9]{6}\.tar\.gz)(\.sha256)?' -print -delete
echo "Backup cleanup completed"
