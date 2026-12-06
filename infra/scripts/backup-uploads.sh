#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$ROOT_DIR/backups}"
BACKUP_FILE="${1:-$BACKUP_DIR/uploads-$(date +"%Y%m%d-%H%M%S").tar.gz}"
umask 077
mkdir -p "$(dirname "$BACKUP_FILE")"

# These are the two mutable media mounts of the production web service.
media=(data/private-card-media data/public-share-media)
if [[ "${SLOVESTO_BACKUP_LEGACY_UPLOADS:-0}" == 1 ]]; then
  media=(public/uploads data/public-share-media)
fi
for directory in "${media[@]}"; do
  [[ -d "$ROOT_DIR/$directory" ]] || { echo "Missing media directory: $directory" >&2; exit 1; }
done
tar --exclude='*/.views' -czf "$BACKUP_FILE" -C "$ROOT_DIR" "${media[@]}"
echo "Media backup completed: $BACKUP_FILE"
