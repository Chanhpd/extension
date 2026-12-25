@echo off
setlocal enabledelayedexpansion

set "SILENT=0"
if /I "%~1"=="--silent" set "SILENT=1"

set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..") do set "REPO_ROOT=%%~fI"

set "EXT_DIR="
if exist "%REPO_ROOT%\soundcloud-tiktok-downloader\manifest.json" (
  set "EXT_DIR=%REPO_ROOT%\soundcloud-tiktok-downloader"
) else if exist "%REPO_ROOT%\manifest.json" (
  set "EXT_DIR=%REPO_ROOT%"
) else (
  if "%SILENT%"=="0" echo Error: Could not locate manifest.json.
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "$repo = 'Chanhpd/extension';" ^
  "$branch = 'main';" ^
  "$subdir = 'soundcloud-tiktok-downloader';" ^
  "$extDir = '%EXT_DIR%';" ^
  "$repoRoot = '%REPO_ROOT%';" ^
  "$silent = ('%SILENT%' -eq '1');" ^
  "function Parse-Ver([string]$v) { $p = ($v -replace '^[vV]','').Split('-')[0].Split('.') | ForEach-Object { [int]($_) }; while ($p.Count -lt 3) { $p += 0 }; return $p }" ^
  "function Is-Newer($a, $b) { $pa = Parse-Ver $a; $pb = Parse-Ver $b; for ($i=0; $i -lt 3; $i++) { if ($pa[$i] -gt $pb[$i]) { return $true }; if ($pa[$i] -lt $pb[$i]) { return $false } }; return $false }" ^
  "$localVer = (Get-Content (Join-Path $extDir 'manifest.json') -Raw | ConvertFrom-Json).version;" ^
  "if (-not $silent) { Write-Host ('Media Downloader Pro Updater (current: v' + $localVer + ')') }" ^
  "if ((Test-Path (Join-Path $repoRoot '.git')) -and (Get-Command git -ErrorAction SilentlyContinue)) {" ^
  "  git -C $repoRoot fetch --quiet origin $branch 2>$null;" ^
  "  $head = (git -C $repoRoot rev-parse HEAD).Trim();" ^
  "  $orig = (git -C $repoRoot rev-parse ('origin/' + $branch)).Trim();" ^
  "  if ($head -eq $orig) { if (-not $silent) { Write-Host ('Already up to date (v' + $localVer + ').') }; exit 0 }" ^
  "  git -C $repoRoot pull --ff-only origin $branch;" ^
  "  if (-not $silent) { Write-Host 'Updated via git! Extension will auto-reload within ~5 minutes.' };" ^
  "  exit 0" ^
  "}" ^
  "$remoteVer = ''; $dlUrl = ''; $isBranch = $false;" ^
  "try {" ^
  "  $rel = Invoke-RestMethod -Uri ('https://api.github.com/repos/' + $repo + '/releases/latest') -Headers @{Accept='application/vnd.github+json'};" ^
  "  $remoteVer = ([string]$rel.tag_name).TrimStart('v','V');" ^
  "  $zip = $rel.assets | Where-Object { $_.name -like '*.zip' } | Select-Object -First 1;" ^
  "  if ($zip) { $dlUrl = $zip.browser_download_url }" ^
  "} catch {}" ^
  "if (-not $remoteVer -or -not $dlUrl) {" ^
  "  $raw = Invoke-RestMethod -Uri ('https://raw.githubusercontent.com/' + $repo + '/' + $branch + '/' + $subdir + '/manifest.json');" ^
  "  $remoteVer = ([string]$raw.version).TrimStart('v','V');" ^
  "  $dlUrl = 'https://github.com/' + $repo + '/archive/refs/heads/' + $branch + '.zip';" ^
  "  $isBranch = $true" ^
  "}" ^
  "if (-not (Is-Newer $remoteVer $localVer)) { if (-not $silent) { Write-Host ('Already on latest version (v' + $localVer + ').') }; exit 0 }" ^
  "if (-not $silent) { Write-Host ('Downloading v' + $remoteVer + '...') }" ^
  "$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('mdpro_upd_' + [guid]::NewGuid().ToString('N'));" ^
  "New-Item -ItemType Directory -Path $tmp | Out-Null;" ^
  "try {" ^
  "  $zipPath = Join-Path $tmp 'update.zip';" ^
  "  Invoke-WebRequest -Uri $dlUrl -OutFile $zipPath;" ^
  "  $extractDir = Join-Path $tmp 'extracted';" ^
  "  Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force;" ^
  "  if ($isBranch) { $manifest = Get-ChildItem -Path $extractDir -Recurse -Filter manifest.json | Where-Object { $_.Directory.Name -eq $subdir } | Select-Object -First 1 }" ^
  "  else { $manifest = Get-ChildItem -Path $extractDir -Recurse -Filter manifest.json | Select-Object -First 1 }" ^
  "  if (-not $manifest) { throw 'manifest.json not found inside archive' }" ^
  "  $src = $manifest.Directory.FullName;" ^
  "  Get-ChildItem -Path $src -Force | ForEach-Object { Copy-Item -Path $_.FullName -Destination $extDir -Recurse -Force };" ^
  "  if (-not $silent) { Write-Host ('Updated to v' + $remoteVer + '! Extension will auto-reload within ~5 minutes.') }" ^
  "} finally { Remove-Item -Path $tmp -Recurse -Force -ErrorAction SilentlyContinue }"

if "%SILENT%"=="0" (
  echo.
  pause
)
