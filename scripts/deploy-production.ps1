[CmdletBinding()]
param(
    [string]$HostAlias = $(if ($env:PROCURENANCE_SSH_HOST) { $env:PROCURENANCE_SSH_HOST } else { 'procurenance-prod' }),
    [string]$FallbackServer = 'ubuntu@54.206.52.69',
    [string]$Identity = $env:PROCURENANCE_SSH_KEY,
    [switch]$SkipBuild,
    [switch]$IncludeVideos,
    [string[]]$PostScripts = @()
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$applyScript = Join-Path $PSScriptRoot 'apply-production-release.sh'

if (-not (Test-Path -LiteralPath $applyScript -PathType Leaf)) {
    throw "Missing remote apply script: $applyScript"
}

# Use ~/.ssh/config alias when available; otherwise fall back to explicit host + key.
$useAlias = $false
$sshConfig = Join-Path $HOME '.ssh\config'
if ((Test-Path -LiteralPath $sshConfig) -and (Select-String -Path $sshConfig -Pattern "^\s*Host\s+$([regex]::Escape($HostAlias))\b" -Quiet)) {
    $useAlias = $true
}
if (-not $useAlias) {
    if ([string]::IsNullOrWhiteSpace($Identity)) {
        throw "No SSH config alias '$HostAlias' found in $sshConfig and no -Identity / PROCURENANCE_SSH_KEY provided."
    }
    if (-not (Test-Path -LiteralPath $Identity -PathType Leaf)) {
        throw "Missing SSH identity key: $Identity"
    }
}
$target = if ($useAlias) { $HostAlias } else { $FallbackServer }
$sshOpts = @('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=12', '-o', 'StrictHostKeyChecking=yes')
if (-not $useAlias) {
    $sshOpts += @('-i', $Identity)
}

Write-Host "[1/5] Checking SSH connectivity to $target..."
$releaseId = 'deploy-' + (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$remoteDir = "releases/$releaseId"
& ssh.exe @sshOpts $target "mkdir -p ~/$remoteDir"
if ($LASTEXITCODE -ne 0) {
    $myIp = try { (Invoke-RestMethod -Uri 'https://api.ipify.org?format=json' -TimeoutSec 8).ip } catch { '<your-current-ip>' }
    throw "Cannot connect to $target over SSH (port 22). Allow inbound SSH (TCP 22) from $myIp/32 in the AWS EC2 Security Group for 54.206.52.69, then re-run this script."
}

if (-not $SkipBuild) {
    Write-Host '[2/5] Building municipal-frontend...'
    Push-Location (Join-Path $repoRoot 'municipal-frontend')
    try {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
    } finally {
        Pop-Location
    }
} else {
    Write-Host '[2/5] Skipping frontend build (-SkipBuild).'
}

Write-Host "[3/5] Packaging checksum-verified release bundle ($releaseId)..."
$stageDir = Join-Path $repoRoot "tmp\$releaseId"
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

# Normalize apply script to LF endings for Ubuntu bash.
$stagedApply = Join-Path $stageDir 'apply-production-release.sh'
$applyContent = [IO.File]::ReadAllText($applyScript).Replace("`r`n", "`n")
[IO.File]::WriteAllText($stagedApply, $applyContent, [Text.UTF8Encoding]::new($false))

$postScriptsPath = Join-Path $stageDir 'post-scripts.txt'
$postContent = if ($PostScripts.Count -gt 0) { ($PostScripts -join "`n") + "`n" } else { '' }
[IO.File]::WriteAllText($postScriptsPath, $postContent, [Text.UTF8Encoding]::new($false))

$env:DEPLOY_STAGE_DIR = $stageDir
$env:DEPLOY_RELEASE_ID = $releaseId
$env:DEPLOY_INCLUDE_VIDEOS = if ($IncludeVideos) { '1' } else { '0' }
try {
    Push-Location $repoRoot
    & node --input-type=module -e @"
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const stageDir = process.env.DEPLOY_STAGE_DIR;
const releaseId = process.env.DEPLOY_RELEASE_ID;
const includeVideos = process.env.DEPLOY_INCLUDE_VIDEOS === '1';

const backendDirs = ['config', 'controllers', 'data', 'middleware', 'models', 'routes', 'scripts', 'services'];
const backendRootFiles = ['index.js', 'package.json', 'package-lock.json', 'seedDemo.js'];
const testDir = 'tests';

const walk = (baseDir, relPrefix) => {
  const out = [];
  const full = path.join(baseDir, relPrefix);
  if (!fs.existsSync(full)) return out;
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.env' || entry.name.startsWith('.env.')) continue;
    const rel = relPrefix ? relPrefix + '/' + entry.name : entry.name;
    if (entry.isDirectory()) {
      out.push(...walk(baseDir, rel));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out;
};

const backendBase = path.join(root, 'municipal_backend');
const runtimeFiles = [];
for (const file of backendRootFiles) {
  if (fs.existsSync(path.join(backendBase, file))) runtimeFiles.push(file);
}
for (const dir of backendDirs) {
  runtimeFiles.push(...walk(backendBase, dir));
}
runtimeFiles.sort();

const testFiles = walk(backendBase, testDir).sort();
const allBackendRel = [...runtimeFiles, ...testFiles].map((f) => 'municipal_backend/' + f);

const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const codeHashes = {};
for (const rel of allBackendRel) {
  codeHashes[rel] = sha256(path.join(root, rel));
}
execFileSync('tar', ['-czf', path.join(stageDir, 'code.tar.gz'), ...allBackendRel], { cwd: root });

const distDir = path.join(root, 'municipal-frontend', 'dist');
const frontendRel = [];
for (const entry of fs.readdirSync(distDir, { withFileTypes: true })) {
  if (!includeVideos && entry.name === 'guide-videos') continue;
  if (entry.isDirectory()) {
    frontendRel.push(...walk(distDir, entry.name));
  } else if (entry.isFile()) {
    frontendRel.push(entry.name);
  }
}
frontendRel.sort();

const frontendHashes = {};
for (const rel of frontendRel) {
  frontendHashes[rel] = sha256(path.join(distDir, rel));
}
execFileSync('tar', ['-czf', path.join(stageDir, 'frontend.tar.gz'), ...frontendRel], { cwd: distDir });

const manifest = {
  releaseId,
  createdAt: new Date().toISOString(),
  runtimeFiles,
  codeHashes,
  frontendHashes,
};
fs.writeFileSync(path.join(stageDir, 'release-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({
  releaseId,
  backendRuntimeFiles: runtimeFiles.length,
  backendTestFiles: testFiles.length,
  frontendFiles: frontendRel.length,
  codeTarKB: Math.round(fs.statSync(path.join(stageDir, 'code.tar.gz')).size / 1024),
  frontendTarKB: Math.round(fs.statSync(path.join(stageDir, 'frontend.tar.gz')).size / 1024),
}));
"@
    if ($LASTEXITCODE -ne 0) { throw 'Release packaging failed.' }
} finally {
    Pop-Location
    Remove-Item Env:DEPLOY_STAGE_DIR, Env:DEPLOY_RELEASE_ID, Env:DEPLOY_INCLUDE_VIDEOS -ErrorAction SilentlyContinue
}

Write-Host "[4/5] Uploading release bundle to ${target}:~/${remoteDir}/..."
$uploadFiles = @(
    (Join-Path $stageDir 'code.tar.gz'),
    (Join-Path $stageDir 'frontend.tar.gz'),
    (Join-Path $stageDir 'release-manifest.json'),
    $stagedApply,
    $postScriptsPath
)
& scp.exe @sshOpts @uploadFiles "${target}:~/${remoteDir}/"
if ($LASTEXITCODE -ne 0) { throw 'SCP upload failed.' }

Write-Host "[5/5] Applying and verifying release on $target..."
& ssh.exe @sshOpts $target "chmod +x ~/$remoteDir/apply-production-release.sh && bash ~/$remoteDir/apply-production-release.sh"
if ($LASTEXITCODE -ne 0) { throw 'Remote production deployment failed.' }

Write-Host "Production deployment ($releaseId) succeeded and is live at https://procurenance.online."
