@echo off
title Abhi Developers
cd /d "%~dp0"

rem --- check Node.js is installed ---
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Download it from https://nodejs.org and run this file again.
  start "" https://nodejs.org
  pause
  exit /b 1
)

rem --- create .env from the example the first time ---
if not exist ".env" if exist ".env.example" copy ".env.example" ".env" >nul

rem --- read PORT from .env (default 8080) ---
set PORT=8080
for /f "tokens=1,* delims==" %%a in ('findstr /b "PORT=" ".env" 2^>nul') do set PORT=%%b

rem --- if the site is already running, just open it ---
netstat -ano | findstr /r /c:":%PORT% .*LISTENING" >nul
if not errorlevel 1 (
  echo Abhi Developers is already running.
  start "" http://localhost:%PORT%
  exit /b 0
)

echo Starting Abhi Developers on http://localhost:%PORT% ...
echo Close this window to stop the site.
echo.
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start "" http://localhost:%PORT%"
node server.js
echo.
echo The server stopped.
pause
