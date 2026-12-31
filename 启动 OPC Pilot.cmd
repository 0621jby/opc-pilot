@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
if not exist "node_modules\tsx" (
  echo Please install dependencies with pnpm install --frozen-lockfile first.
  pause
  exit /b 1
)
echo OPC Pilot - http://127.0.0.1:3370
node --import tsx scripts/pilot.ts
if errorlevel 1 pause
