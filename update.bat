@echo off
title Abhi Developers - update live site
cd /d "%~dp0"
rem Saves your changes to GitHub. Render sees the push and redeploys the live site in 1-3 minutes.
rem Usage: double-click, or   update.bat "what you changed"

if not exist ".git" (echo This folder is not on GitHub yet. Run publish.bat first. & pause & exit /b 1)

set MSG=%~1
if "%MSG%"=="" set /p MSG=What did you change? (Enter = "Update"): 
if "%MSG%"=="" set MSG=Update
for /f "tokens=1-2 delims= " %%a in ('powershell -NoProfile -Command "Get-Date -Format 'yyyy-MM-dd HH:mm'"') do set STAMP=%%a %%b

rem copy your published projects, team and contact details (public content only) so the live site shows them
node server.js --export-public
if errorlevel 1 (echo Could not export the website content. & pause & exit /b 1)

git add -A
git diff --cached --name-only | findstr /i /r "^\.env$ ^data/" >nul && (echo STOP: .env or data\ is staged. Check .gitignore. & git reset -q & pause & exit /b 1)
git diff --cached --quiet && (echo Nothing changed since the last update.) || git commit -q -m "%MSG% (%STAMP%)"

git pull --rebase -q origin main
git push -q origin main
if errorlevel 1 (echo. & echo Push failed. Read the message above. & pause & exit /b 1)

echo.
echo Pushed to GitHub. Render is redeploying the live site now (1-3 minutes).
git log -1 --pretty="Latest: %%h %%s"
timeout /t 6 >nul
