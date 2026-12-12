@echo off
title Abhi Developers - publish to GitHub
cd /d "%~dp0"
rem First-time setup: creates the GitHub repository and uploads the project.
rem Secrets (.env) and the database (data\) are never uploaded - see .gitignore.

where git >nul 2>nul || (echo Git is not installed. Get it from https://git-scm.com & pause & exit /b 1)
where gh  >nul 2>nul || (echo GitHub CLI is not installed. Get it from https://cli.github.com & pause & exit /b 1)
gh auth status >nul 2>nul || gh auth login

set REPO=abhi-developers
if not "%~1"=="" set REPO=%~1

if not exist ".git" (
  git init -b main
)
git config user.name  >nul 2>nul || git config user.name "Veera Siva Abhiram"
git config user.email >nul 2>nul || git config user.email "veerasivaabhiram5744@gmail.com"

rem safety check: stop if a secret file would be committed
git add -A
git diff --cached --name-only | findstr /i /r "^\.env$ ^data/" >nul && (echo STOP: .env or data\ is staged. Check .gitignore. & git reset -q & pause & exit /b 1)
git commit -m "Publish Abhi Developers website" 2>nul

git remote get-url origin >nul 2>nul
if errorlevel 1 (
  gh repo create %REPO% --public --source=. --remote=origin --push --description "Abhi Developers - studio website with admin, employee and client portals"
) else (
  git push -u origin main
)
if errorlevel 1 (echo. & echo Upload failed. Read the message above. & pause & exit /b 1)
echo.
echo Done. Your code is on GitHub:
gh repo view --json url -q .url
echo From now on, run update.bat after every change.
pause
