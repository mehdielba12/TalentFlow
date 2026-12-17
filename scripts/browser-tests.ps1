$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
 docker build -f frontend/Dockerfile.e2e -t talentflow-e2e frontend
 if($LASTEXITCODE){throw 'Browser image build failed'}
 $root=(Get-Location).Path.Replace('\','/')
 docker run --rm --env-file .env -v "${root}/test-results/browser:/tests/test-results" -v "${root}/playwright-report:/tests/playwright-report" talentflow-e2e
 if($LASTEXITCODE){throw 'Browser tests failed'}
} finally {Pop-Location}
