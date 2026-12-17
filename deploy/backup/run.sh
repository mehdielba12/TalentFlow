#!/bin/sh
set -eu
: "${RESTIC_REPOSITORY:?Set encrypted backup repository}"
: "${RESTIC_PASSWORD:?Set repository encryption password}"
run_backup() {
  mkdir -p /scratch
  python3 /backup/snapshot.py || return 1
  pg_restore --list /scratch/snapshot/talentflow.dump >/dev/null || return 1
  if ! restic snapshots --json >/dev/null 2>&1; then restic init || return 1; fi
  # Back up the verified logical S3 snapshot, never live SeaweedFS internals.
  paths="/scratch/snapshot /keys"
  # shellcheck disable=SC2086
  restic backup $paths --tag talentflow || return 1
  restic forget --tag talentflow --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune || return 1
  psql -v ON_ERROR_STOP=1 -c "INSERT INTO operations_events(kind,detail) VALUES('Backup','Encrypted database, keys and documents snapshot completed');" >/dev/null || return 1
  # Keep the last verified scratch snapshot; it is overwritten by the next run.
}
trap 'exit 0' TERM INT
while true; do
  result=0
  if run_backup; then echo 'Backup completed'; else result=1; echo 'Backup failed; retry at next interval' >&2; fi
  if [ "${BACKUP_ONCE:-false}" = true ]; then exit "$result"; fi
  sleep "${BACKUP_INTERVAL_SECONDS:-86400}" & wait $!
done
