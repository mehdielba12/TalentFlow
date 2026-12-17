$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
$store='talentflow-s3-test-'+[Guid]::NewGuid().ToString('N').Substring(0,8)
$runner=$store+'-runner'
$repoRoot=(Get-Location).Path.Replace('\','/')
$envPath=Join-Path (Get-Location) 'test-results/backup-test.env'
try{
 New-Item -ItemType Directory -Force test-results | Out-Null
 $dbPassword=(Get-Content .env | Where-Object {$_ -like 'DB_PASSWORD=*'}).Substring(12)
 $documentSecret=(Get-Content .env | Where-Object {$_ -like 'STORAGE_SECRET=*'}).Substring(15)
 $secret=[Guid]::NewGuid().ToString('N')+[Guid]::NewGuid().ToString('N')
 @("PGHOST=db","PGUSER=talentflow","PGDATABASE=talentflow","PGPASSWORD=$dbPassword","AWS_ACCESS_KEY_ID=local-test","AWS_SECRET_ACCESS_KEY=$secret","AWS_DEFAULT_REGION=us-east-1","RESTIC_REPOSITORY=s3:http://${store}:5000/talentflow","RESTIC_PASSWORD=$secret","BACKUP_ONCE=true") | Set-Content -LiteralPath $envPath
 @('DOCUMENT_S3_ENDPOINT=http://storage:8333','DOCUMENT_S3_ACCESS_KEY=talentflow',"DOCUMENT_S3_SECRET_KEY=$documentSecret") | Add-Content -LiteralPath $envPath
 docker run -d --name $store --network talentflow_default motoserver/moto:5.1.1 | Out-Null
 if($LASTEXITCODE){throw 'S3 test server failed'}
 docker exec $store python -c "import boto3,time; time.sleep(2); boto3.client('s3',endpoint_url='http://localhost:5000',aws_access_key_id='local-test',aws_secret_access_key='local-test').create_bucket(Bucket='talentflow')"
 if($LASTEXITCODE){throw 'Test bucket failed'}
 docker build -t talentflow-backup deploy/backup
 if($LASTEXITCODE){throw 'Backup image failed'}
 $before=docker compose exec -T db psql -U talentflow -d talentflow -At -c "select coalesce(max(id),0) from operations_events;"
 docker run -d --name $runner --network talentflow_default --env-file $envPath -e BACKUP_ONCE=false -e BACKUP_INTERVAL_SECONDS=2 -v talentflow_keys:/keys:ro -v talentflow_storage:/objects:ro talentflow-backup | Out-Null
 if($LASTEXITCODE){throw 'Scheduled backup failed to start'}
 $scheduled=0
 for($n=0;$n -lt 40;$n++){
  $scheduled=[int](docker compose exec -T db psql -U talentflow -d talentflow -At -c "select count(*) from operations_events where kind='Backup' and id>$before;")
  if($scheduled -ge 2){break}
  Start-Sleep -Seconds 1
 }
 docker stop $runner | Out-Null
 docker logs $runner --tail 8
 if($scheduled -lt 2){throw 'Two scheduled encrypted S3 backups did not complete'}
 # On Linux, restore as the calling user so the restored files can be read and removed afterwards.
 New-Item -ItemType Directory -Force test-results/s3-restore | Out-Null
 $userArgs=if($IsLinux){@('--user',"$(id -u):$(id -g)")}else{@()}
 docker run --rm --network talentflow_default --env-file $envPath @userArgs --entrypoint restic -v "${repoRoot}/test-results/s3-restore:/restore" talentflow-backup --no-cache restore latest --target /restore
 if($LASTEXITCODE){throw 'Restic recovery failed'}
 $snapshot=Join-Path $repoRoot 'test-results/s3-restore/scratch/snapshot'
 $dump=Join-Path $snapshot 'talentflow.dump'
 (Get-FileHash -LiteralPath $dump -Algorithm SHA256).Hash | Set-Content -LiteralPath ($dump+'.sha256')
 ./scripts/verify-restore.ps1 -BackupPath $dump -SnapshotPath $snapshot
 if(!(Get-ChildItem 'test-results/s3-restore/keys' -Filter '*.xml')){throw 'Cookie/OAuth encryption keys missing'}
 if(!(Test-Path -LiteralPath (Join-Path $snapshot 'manifest.json'))){throw 'Document snapshot manifest missing'}
 @{scheduled=$scheduled;databaseRestored=$true;keysRecovered=$true;documentsRecovered=$true;destination='Local Moto S3 test service'} | ConvertTo-Json | Set-Content 'test-results/backup-s3.json'
 Write-Host 'PASS: repeated scheduled encrypted S3-compatible backups, database restore, encryption keys and CV storage recovery (local Moto test service)'
}finally{
 docker rm -f $runner 2>$null | Out-Null
 docker rm -f $store | Out-Null
 if(Test-Path -LiteralPath $envPath){Remove-Item -LiteralPath $envPath}
 $restorePath=[IO.Path]::GetFullPath((Join-Path $repoRoot 'test-results/s3-restore'))
 $expectedRestore=[IO.Path]::GetFullPath((Join-Path (Get-Location) 'test-results/s3-restore'))
 if($restorePath -ne $expectedRestore){throw 'Restore cleanup boundary mismatch'}
 if(Test-Path -LiteralPath $restorePath){Remove-Item -LiteralPath $restorePath -Recurse -Force}
 Pop-Location
}
