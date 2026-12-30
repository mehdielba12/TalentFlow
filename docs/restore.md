# Restore PostgreSQL, encryption keys and documents

The automatic backup is an encrypted Restic snapshot containing `/scratch/snapshot/`
(`talentflow.dump`, checksum, `manifest.json`, `objects/<S3 key>`) and `/keys/`.
It copies logical S3 objects, not the live SeaweedFS data directory. This works for
the bundled service and external S3-compatible providers.

## Consistency contract

The backup process holds PostgreSQL advisory lock **724303**, exports a repeatable-read
snapshot, uses that exact snapshot for `pg_dump` and the document manifest, downloads
every referenced S3 object and verifies SHA-256. The application garbage collector
takes the same lock before physically removing objects. New uploads and logical
deletions can continue; snapshot-referenced objects remain available during copying.
After the copy is verified the lock is released and Restic uploads the immutable
local snapshot. Connection loss releases the lock automatically. A failed copy is
not uploaded or recorded as a successful backup. Direct deletion through an S3
console or lifecycle rule bypasses this contract; do not delete current objects
outside the application. Keep S3 versioning as additional protection where available.

## Recovery procedure

1. Stop API/workers or direct traffic to a maintenance page. Restore into a separate
   PostgreSQL database and a separate, private S3 bucket first. Never overwrite a
   live database during a recovery drill.
2. Supply the Restic repository, Restic password and repository credentials through
   your secret manager or a protected environment file. Run `restic snapshots`, pick
   a specific snapshot ID, then `restic restore SNAPSHOT_ID --target /restore` in the
   backup image. Mount a new writable recovery directory at `/restore` and override
   the image entrypoint to `restic`.
3. Locate `/restore/scratch/snapshot`. Verify `talentflow.dump.sha256` against the dump
   before restoration (`Get-FileHash` on Windows, `sha256sum` on Linux).
4. Create a fresh database with PostgreSQL 17 tools, then run
   `pg_restore --exit-on-error --dbname=RECOVERY_DATABASE talentflow.dump`.
   The restoring account needs permissions for the existing extensions. Check the
   `schema_migrations` rows and checksums; never edit an applied migration.
5. Restore `/restore/keys` into the API's `/keys` volume with restrictive permissions.
   These keys are needed to decrypt saved OAuth tokens and validate cookies. A DB-only
   restore cannot recover encrypted provider tokens if the keys are lost.
6. With `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` and `PGDATABASE` pointing to the
   recovered database, run the verifier from the backup image:

   ```sh
   python3 /backup/verify_objects.py /restore/scratch/snapshot --database
   ```

   This compares **every** external reference in the recovered DB against the manifest,
   rejects missing files, traversal/duplicate keys and SHA-256 mismatches, and checks
   documents stored inline in PostgreSQL. A non-zero exit blocks recovery.
7. Upload the contents of `snapshot/objects/` into the new S3 bucket, preserving each
   relative key (`documents/<id>`). Use your provider CLI or an S3 SDK. Verify the
   uploaded bytes against `manifest.json`; ETag alone is not a SHA-256 check. Do not
   mount these logical files as SeaweedFS's internal data directory.
8. Configure the API with the recovered DB, keys and new S3 bucket credentials. Start
   it privately, check `/api/health`, sign in, download sample CVs, check tenant access
   and test one calendar token decryption if configured. API downloads also verify
   SHA-256. Only then switch traffic. Keep the previous environment available until
   the new one passes the recovery checklist.

## Reproducible local drill

Start the **full** local profile as described in the [README](../README.md), then run:

```powershell
./scripts/verify-backup-s3.ps1
```

This builds the backup image, uses a temporary local Moto repository, waits for two
scheduled backups, restores the latest snapshot, restores its DB into a generated
temporary database and verifies every document reference and hash. It checks keys
were recovered and removes its temporary repository, restored files and DB. Results
are written to `test-results/backup-s3.json`.

For a manually restored snapshot:

```powershell
./scripts/verify-restore.ps1 -BackupPath C:/recovery/snapshot/talentflow.dump -SnapshotPath C:/recovery/snapshot
```

This uses the existing local DB server and `talentflow-backup` image; it creates and
drops only an internally generated recovery database. It does not replace live data.
The older `scripts/backup.ps1` is a DB-only convenience dump; use the automatic backup
and complete snapshot for recovery of S3 documents and encryption keys.
