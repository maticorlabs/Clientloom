@echo off
setlocal
title Clientloom
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Clientloom needs Node.js 24 or newer. You find it at https://nodejs.org/
  pause
  exit /b 1
)
node src\launch.js
if errorlevel 1 pause
