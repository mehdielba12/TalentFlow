param([string]$OutputDirectory=(Join-Path $PSScriptRoot '../backups'))
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
 $directory=[IO.Path]::GetFullPath($OutputDirectory)
 New-Item -ItemType Directory -Force -Path $directory | Out-Null
 $name='talentflow-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'.dump'
 docker compose exec -T db pg_dump -U talentflow -d talentflow -Fc -f /tmp/talentflow-backup.dump
 if($LASTEXITCODE){throw 'pg_dump failed'}
 $path=Join-Path $directory $name
 docker compose cp db:/tmp/talentflow-backup.dump $path
 if($LASTEXITCODE){throw 'Backup copy failed'}
 (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash | Set-Content -LiteralPath ($path+'.sha256')
 Write-Host "Backup saved: $path (includes private CVs and pending emails)"
} finally {Pop-Location}
