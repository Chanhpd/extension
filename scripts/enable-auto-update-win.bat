@echo off
setlocal enabledelayedexpansion

set "TASK_NAME=MediaDownloaderProAutoUpdater"
set "SCRIPT_DIR=%~dp0"
set "UPDATER_BAT=%SCRIPT_DIR%update-win.bat"

if not exist "%UPDATER_BAT%" (
  echo Error: "%UPDATER_BAT%" not found.
  pause
  exit /b 1
)

schtasks /Query /TN "%TASK_NAME%" >nul 2>&1
if %ERRORLEVEL%==0 (
  echo Background auto-updater is currently ENABLED ^(%TASK_NAME%^).
  set /p "REPLY=Do you want to DISABLE and remove it? [y/N]: "
  if /I "!REPLY!"=="y" (
    schtasks /Delete /TN "%TASK_NAME%" /F >nul
    echo Disabled background auto-updater. ^(In-app update notifications remain active.^)
  ) else (
    echo Keeping background auto-updater enabled.
  )
  pause
  exit /b 0
)

schtasks /Create /TN "%TASK_NAME%" /TR "cmd.exe /c \"\"%UPDATER_BAT%\" --silent\"" /SC HOURLY /MO 6 /F >nul
if %ERRORLEVEL%==0 (
  echo Enabled! Media Downloader Pro will auto-check and update every 6 hours ^(0 RAM when idle^).
  echo Run this script again anytime to disable it.
) else (
  echo Failed to create scheduled task. Try running as Administrator.
)
pause
