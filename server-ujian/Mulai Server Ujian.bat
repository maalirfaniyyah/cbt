@echo off
title A-CBT Server Ujian
cd /d "%~dp0"
if not exist "node\node.exe" (
  echo File node\node.exe tidak ditemukan. Salin ulang folder Server Ujian dengan lengkap.
  pause
  exit /b 1
)
set CBT_BUKA=1
"node\node.exe" --no-warnings "app\server.mjs"
echo.
echo Server Ujian berhenti.
pause
