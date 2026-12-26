@echo off
setlocal
title Clientloom
cd /d "%~dp0"
node src\stop.js
if errorlevel 1 pause
"%SystemRoot%\System32\timeout.exe" /t 3 >nul 2>nul
