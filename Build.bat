@echo off
rem Vibe Magic — one-click build.
rem Creates (or updates) the "VibeMagic" folder on your desktop:  VibeMagic.exe  +  WorkFlow\ (your projects)  +  app\ (runtime)
rem Needs Node.js 18 or newer (https://nodejs.org). The first build downloads Electron once.
setlocal
cd /d "%~dp0"
title Vibe Magic build
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to build Vibe Magic: https://nodejs.org
  pause
  exit /b 1
)
node scripts\build.js %*
if errorlevel 1 (
  echo.
  echo Build failed - see the message above.
  pause
  exit /b 1
)
echo.
echo Vibe Magic is ready: open VibeMagic.exe in the VibeMagic folder on your desktop.
pause
