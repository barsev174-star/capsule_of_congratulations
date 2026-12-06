#!/bin/sh
# Run in the deployed checkout. Read-only; status 1 signals low disk space.
set -eu
cd "$(dirname "$0")/../.."
df -h .
du -sh backups data/private-card-media data/public-share-media
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T postgres sh -c 'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT pg_size_pretty(pg_database_size(current_database())) AS database,
       pg_size_pretty(COALESCE(sum(octet_length(file_bytes)), 0)::bigint) AS gift_photos
FROM personal_gift_media;
SQL
docker system df
available=$(df -Pk . | awk 'NR==2 {print $4}')
used=$(df -Pk . | awk 'NR==2 {gsub(/%/,"",$5);print $5}')
if [ "$available" -lt 3145728 ] || [ "$used" -ge 90 ]; then
  logger -p user.warning -t slovesto-disk "Low disk space: ${available} KiB free, ${used}% used"
  exit 1
fi
