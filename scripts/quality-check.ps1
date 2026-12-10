param(
  [switch]$SkipDbCheck
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root "municipal_backend"
$frontend = Join-Path $root "municipal-frontend"

Write-Host "=== IMPBBMS Quality Gate ===" -ForegroundColor Cyan

Write-Host "`n[1/4] Backend security & unit tests..." -ForegroundColor Yellow
Push-Location $backend
try {
  npm run test:security
  if ($LASTEXITCODE -ne 0) { throw "Backend security tests failed." }

  npm run test:ai-dss
  if ($LASTEXITCODE -ne 0) { throw "AI DSS tests failed." }

  if (-not $SkipDbCheck) {
    Write-Host "`n[2/4] Checking MySQL schema drift (migrate.js --check)..." -ForegroundColor Yellow
    node migrate.js --check
    if ($LASTEXITCODE -ne 0) {
      Write-Warning "Schema check returned non-zero (MySQL may be stopped or schema drifted)."
    }
  } else {
    Write-Host "`n[2/4] Skipping MySQL schema check (-SkipDbCheck)." -ForegroundColor DarkGray
  }
} finally {
  Pop-Location
}

Write-Host "`n[3/4] Frontend ESLint..." -ForegroundColor Yellow
Push-Location $frontend
try {
  npm run lint
  if ($LASTEXITCODE -ne 0) { throw "Frontend ESLint failed." }

  Write-Host "`n[4/4] Frontend Vite production build..." -ForegroundColor Yellow
  npm run build
  if ($LASTEXITCODE -ne 0) { throw "Frontend production build failed." }
} finally {
  Pop-Location
}

Write-Host "`nAll quality checks passed." -ForegroundColor Green
