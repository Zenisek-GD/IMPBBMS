# ProcureNance (IMPBBMS) - Local Development Launcher
# Starts Laragon MySQL (if not already listening on 3306), verifies schema
# migrations, and launches Backend (:3000) + Frontend (:5173) in separate
# local PowerShell windows.

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $RootDir "municipal_backend"
$FrontendDir = Join-Path $RootDir "municipal-frontend"

Write-Host ""
Write-Host "=== ProcureNance (IMPBBMS) Local Launcher ===" -ForegroundColor Cyan

# 1. Ensure MySQL is listening on port 3306
$mysqlListening = Get-NetTCPConnection -LocalPort 3306 -State Listen -ErrorAction SilentlyContinue
if (-not $mysqlListening) {
    $mysqld = "C:\laragon\bin\mysql\mysql-8.4.3-winx64\bin\mysqld.exe"
    $myIni  = "C:\laragon\bin\mysql\mysql-8.4.3-winx64\my.ini"
    if (Test-Path $mysqld) {
        Write-Host "-> Starting Laragon MySQL 8.4.3 on port 3306..." -ForegroundColor Yellow
        Start-Process -FilePath $mysqld -ArgumentList "--defaults-file=`"$myIni`"" -WindowStyle Hidden
        $ready = $false
        for ($i = 0; $i -lt 20; $i++) {
            Start-Sleep -Milliseconds 500
            if (Get-NetTCPConnection -LocalPort 3306 -State Listen -ErrorAction SilentlyContinue) {
                $ready = $true
                break
            }
        }
        if (-not $ready) {
            Write-Host "[ERROR] MySQL failed to bind to port 3306. Open Laragon and click Start All." -ForegroundColor Red
            exit 1
        }
        Write-Host "[OK] Laragon MySQL is listening on port 3306." -ForegroundColor Green
    } else {
        Write-Host "[ERROR] MySQL is not listening on port 3306 and Laragon mysqld.exe was not found. Start MySQL first." -ForegroundColor Red
        exit 1
    }
} else {
    Write-Host "[OK] MySQL is already listening on port 3306." -ForegroundColor Green
}

# 2. Verify schema migrations are up to date
Write-Host "-> Checking database migrations..." -ForegroundColor Yellow
Push-Location $BackendDir
try {
    node migrate.js
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Database migration failed. Check Laragon MySQL and municipal_backend/.env." -ForegroundColor Red
        exit 1
    }
} finally {
    Pop-Location
}

# 3. Launch Backend (:3000) and Frontend (:5173) in separate local PowerShell windows
Write-Host "-> Opening Backend window (http://localhost:3000)..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList @(
    "-NoExit",
    "-Command",
    "Set-Location '$BackendDir'; `$Host.UI.RawUI.WindowTitle = 'ProcureNance Backend (:3000)'; npm run xian-start"
)

Write-Host "-> Opening Frontend window (http://localhost:5173)..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList @(
    "-NoExit",
    "-Command",
    "Set-Location '$FrontendDir'; `$Host.UI.RawUI.WindowTitle = 'ProcureNance Frontend (:5173)'; npm run dev"
)

Write-Host ""
Write-Host "[OK] ProcureNance is starting!" -ForegroundColor Green
Write-Host "  Open in browser: http://localhost:5173" -ForegroundColor White
Write-Host "  Role logins:     LOCAL_ROLE_LOGINS.md (password: Passw0rd!)" -ForegroundColor Gray
Write-Host ""
