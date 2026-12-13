@echo off
title Abhi Developers - turn on CI/CD
cd /d "%~dp0"
rem Moves the GitHub Actions workflows into place, makes Render deploy only after the tests pass, and pushes.
if not exist ".github\workflows" mkdir ".github\workflows"
copy /y "ci-setup\ci.yml" ".github\workflows\ci.yml" >nul || (echo Could not copy ci.yml & pause & exit /b 1)
copy /y "ci-setup\keep-warm.yml" ".github\workflows\keep-warm.yml" >nul || (echo Could not copy keep-warm.yml & pause & exit /b 1)
powershell -NoProfile -Command "(Get-Content render.yaml) -replace autoDeployTrigger: commit .*,autoDeployTrigger: checksPass   # deploy only after the GitHub Actions tests pass | Set-Content render.yaml"
echo Testing locally first...
node test\smoke.mjs || (echo Tests failed, nothing was pushed. & pause & exit /b 1)
call update.bat "Turn on CI/CD: tests on every push, keep-awake ping, deploy after checks pass"
echo.
echo Done. See the runs at: https://github.com/ABHIRAM5744/abhi-developers/actions
pause
