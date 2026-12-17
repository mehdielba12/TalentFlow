param([Parameter(Mandatory)][string]$BackupPath, [string]$SnapshotPath)
$ErrorActionPreference='Stop'
$backup=(Resolve-Path -LiteralPath $BackupPath).Path
if(!(Test-Path -LiteralPath ($backup+'.sha256'))){throw 'Backup checksum sidecar is required'}
if((Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash -ne (Get-Content -LiteralPath ($backup+'.sha256')).Trim()){throw 'Backup checksum mismatch'}
$target='restore_check_'+[Guid]::NewGuid().ToString('N')
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
 docker compose cp $backup db:/tmp/talentflow-restore.dump
 if($LASTEXITCODE){throw 'Copy failed'}
 docker compose exec -T db createdb -U talentflow $target
 if($LASTEXITCODE){throw 'Isolated database creation failed'}
 docker compose exec -T db pg_restore -U talentflow -d $target --exit-on-error /tmp/talentflow-restore.dump
 if($LASTEXITCODE){throw 'Restore failed'}
 $query="select (select count(*) from schema_migrations) as migrations,(select count(*) from applications) as applications,(select count(*) from documents) as documents,(select count(*) from documents where upper(encode(sha256(content),'hex'))<>sha256) as corrupted_cvs;"
 $result=docker compose exec -T db psql -U talentflow -d $target -At -c $query
 if($LASTEXITCODE){throw 'Integrity query failed'}
 $counts=$result.Trim().Split('|');if([int]$counts[0] -lt 2 -or [int]$counts[3] -ne 0){throw 'Migration/CV integrity check failed'}
 if($SnapshotPath){
  $snapshot=(Resolve-Path -LiteralPath $SnapshotPath).Path.Replace('\','/')
  docker run --rm --network talentflow_default --env-file .env -e PGHOST=db -e PGUSER=talentflow -e "PGDATABASE=$target" -v "${snapshot}:/snapshot:ro" --entrypoint sh talentflow-backup -c 'PGPASSWORD="$DB_PASSWORD" python3 /backup/verify_objects.py /snapshot --database'
  if($LASTEXITCODE){throw 'Restored document references or SHA-256 verification failed'}
 }
 Write-Host "PASS: isolated restore, migrations=$($counts[0]), applications=$($counts[1]), PDFs=$($counts[2]), corrupted PDFs=0"
} finally {
 # The target is an internally generated disposable database, never the active database.
 if($target -match '^restore_check_[a-f0-9]{32}$'){docker compose exec -T db dropdb -U talentflow --if-exists $target}
 Pop-Location
}
