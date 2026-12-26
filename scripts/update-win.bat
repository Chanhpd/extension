@echo off
setlocal enabledelayedexpansion

set "SILENT=0"
set "TARGET_EXT="

:parse_args
if "%~1"=="" goto after_args
if /I "%~1"=="--silent" (
  set "SILENT=1"
  shift
  goto parse_args
)
if /I "%~1"=="--ext" (
  set "TARGET_EXT=%~2"
  shift
  shift
  goto parse_args
)
shift
goto parse_args
:after_args

set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..") do set "REPO_ROOT=%%~fI"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "$repo = 'Chanhpd/extension';" ^
  "$branch = 'main';" ^
  "$repoRoot = '%REPO_ROOT%';" ^
  "$targetExt = '%TARGET_EXT%';" ^
  "$silent = ('%SILENT%' -eq '1');" ^
  "function Parse-Ver([string]$v) { $p = ($v -replace '^[vV]','').Split('-')[0].Split('.') | ForEach-Object { [int]($_) }; while ($p.Count -lt 3) { $p += 0 }; return $p }" ^
  "function Is-Newer($a, $b) { $pa = Parse-Ver $a; $pb = Parse-Ver $b; for ($i=0; $i -lt 3; $i++) { if ($pa[$i] -gt $pb[$i]) { return $true }; if ($pa[$i] -lt $pb[$i]) { return $false } }; return $false }" ^
  "if ((Test-Path (Join-Path $repoRoot '.git')) -and (Get-Command git -ErrorAction SilentlyContinue)) {" ^
  "  git -C $repoRoot fetch --quiet origin $branch 2>$null;" ^
  "  $head = (git -C $repoRoot rev-parse HEAD).Trim();" ^
  "  $orig = (git -C $repoRoot rev-parse ('origin/' + $branch)).Trim();" ^
  "  if ($head -eq $orig) { if (-not $silent) { Write-Host 'Already up to date.' }; exit 0 }" ^
  "  git -C $repoRoot pull --ff-only origin $branch;" ^
  "  if (-not $silent) { Write-Host 'Updated via git! Extensions will auto-reload within ~5 minutes.' };" ^
  "  exit 0" ^
  "}" ^
  "$extDirs = @();" ^
  "if ($targetExt) {" ^
  "  $d = Join-Path $repoRoot $targetExt;" ^
  "  if (-not (Test-Path (Join-Path $d 'manifest.json'))) { throw ('Extension folder not found: ' + $targetExt) }" ^
  "  $extDirs += (Get-Item $d)" ^
  "} elseif (Test-Path (Join-Path $repoRoot 'manifest.json')) {" ^
  "  $extDirs += (Get-Item $repoRoot)" ^
  "} else {" ^
  "  Get-ChildItem -Path $repoRoot -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'manifest.json') } | ForEach-Object { $extDirs += $_ }" ^
  "}" ^
  "if ($extDirs.Count -eq 0) { throw 'No extension directories containing manifest.json found.' }" ^
  "$releases = @();" ^
  "try { $releases = Invoke-RestMethod -Uri ('https://api.github.com/repos/' + $repo + '/releases?per_page=30') -Headers @{Accept='application/vnd.github+json'} } catch {}" ^
  "foreach ($dir in $extDirs) {" ^
  "  $extDir = $dir.FullName;" ^
  "  $extId = $dir.Name;" ^
  "  $idFile = Join-Path (Join-Path $extDir 'updater') '.ext-id';" ^
  "  if ($targetExt) { $extId = $targetExt }" ^
  "  elseif (Test-Path $idFile) { $saved = (Get-Content $idFile -Raw).Trim(); if ($saved) { $extId = $saved } }" ^
  "  else { $extId = ($extId -replace '-v\d+(\.\d+)*(-[^\s]+)?$','') }" ^
  "  $localVer = (Get-Content (Join-Path $extDir 'manifest.json') -Raw | ConvertFrom-Json).version;" ^
  "  if (-not $silent) { Write-Host ('[' + $extId + '] Current: v' + $localVer) }" ^
  "  $prefix = $extId + '-v';" ^
  "  $bestVer = ''; $dlUrl = ''; $isBranch = $false;" ^
  "  foreach ($rel in $releases) {" ^
  "    if ($rel.draft -or $rel.prerelease) { continue }" ^
  "    $tag = [string]$rel.tag_name;" ^
  "    if ($tag.ToLower().StartsWith($prefix.ToLower())) {" ^
  "      $ver = $tag.Substring($prefix.Length);" ^
  "      if ($ver -match '^\d+(\.\d+)*') {" ^
  "        if (-not $bestVer -or (Is-Newer $ver $bestVer)) {" ^
  "          $zip = $rel.assets | Where-Object { $_.name -like ($extId + '*.zip') } | Select-Object -First 1;" ^
  "          if (-not $zip) { $zip = $rel.assets | Where-Object { $_.name -like '*.zip' } | Select-Object -First 1 }" ^
  "          if ($zip) { $bestVer = $ver; $dlUrl = $zip.browser_download_url }" ^
  "        }" ^
  "      }" ^
  "    }" ^
  "  }" ^
  "  if (-not $bestVer -or -not $dlUrl) {" ^
  "    try {" ^
  "      $raw = Invoke-RestMethod -Uri ('https://raw.githubusercontent.com/' + $repo + '/' + $branch + '/' + $extId + '/manifest.json');" ^
  "      $bestVer = ([string]$raw.version).TrimStart('v','V');" ^
  "      $dlUrl = 'https://github.com/' + $repo + '/archive/refs/heads/' + $branch + '.zip';" ^
  "      $isBranch = $true" ^
  "    } catch { if (-not $silent) { Write-Host ('[' + $extId + '] Offline or unable to reach GitHub.') }; continue }" ^
  "  }" ^
  "  if (-not (Is-Newer $bestVer $localVer)) { if (-not $silent) { Write-Host ('[' + $extId + '] Already on latest (v' + $localVer + ').') }; continue }" ^
  "  if (-not $silent) { Write-Host ('[' + $extId + '] Downloading v' + $bestVer + '...') }" ^
  "  $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('mdpro_upd_' + [guid]::NewGuid().ToString('N'));" ^
  "  New-Item -ItemType Directory -Path $tmp | Out-Null;" ^
  "  try {" ^
  "    $zipPath = Join-Path $tmp 'update.zip';" ^
  "    Invoke-WebRequest -Uri $dlUrl -OutFile $zipPath;" ^
  "    $extractDir = Join-Path $tmp 'extracted';" ^
  "    Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force;" ^
  "    if ($isBranch) { $manifest = Get-ChildItem -Path $extractDir -Recurse -Filter manifest.json | Where-Object { $_.Directory.Name -eq $extId } | Select-Object -First 1 }" ^
  "    else { $manifest = Get-ChildItem -Path $extractDir -Recurse -Filter manifest.json | Select-Object -First 1 }" ^
  "    if (-not $manifest) { throw 'manifest.json not found inside archive' }" ^
  "    $src = $manifest.Directory.FullName;" ^
  "    Get-ChildItem -Path $src -Force | ForEach-Object { Copy-Item -Path $_.FullName -Destination $extDir -Recurse -Force };" ^
  "    if (-not $silent) { Write-Host ('[' + $extId + '] Updated to v' + $bestVer + '! Auto-reloads within ~5 minutes.') }" ^
  "  } finally { Remove-Item -Path $tmp -Recurse -Force -ErrorAction SilentlyContinue }" ^
  "}"

if "%SILENT%"=="0" (
  echo.
  pause
)
