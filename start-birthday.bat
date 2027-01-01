@echo off
title Birthday Wishes - Kanimozhi
cd /d "%~dp0"
echo Scanning /videos and updating manifest.json...
node refresh-manifest.mjs
echo.
echo Starting birthday wishes website at http://127.0.0.1:4173
start "" cmd /c "timeout /t 1 /nobreak >nul & start http://127.0.0.1:4173"
node serve.mjs
pause
