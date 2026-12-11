@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 22.12 or newer from https://nodejs.org/.
  pause
  exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
  echo npm was not found. Install a complete Node.js distribution from https://nodejs.org/.
  pause
  exit /b 1
)
node -e "const v=process.versions.node.split('.').map(Number);process.exit(v[0]>22?0:(v[0]===22&&v[1]>=12?0:1));"
if errorlevel 1 (
  echo Afterimage requires Node.js 22.12 or newer. Update Node from https://nodejs.org/.
  pause
  exit /b 1
)
if not exist package-lock.json (
  echo package-lock.json is missing. Extract the entire project folder before launching.
  pause
  exit /b 1
)
echo.
echo Afterimage - preparing the local app
echo Installing pinned packages. Internet access is required for initial setup.
call npm ci
if errorlevel 1 (
  echo Package installation failed. Check the internet connection and try again.
  pause
  exit /b 1
)
echo.
echo Starting Afterimage. Keep this window open; press Ctrl+C to stop.
echo Your browser will open the local app. Choose Start webcam when ready.
call npm start
if errorlevel 1 (
  echo The local app could not start. Review the message above.
  pause
  exit /b 1
)
endlocal
