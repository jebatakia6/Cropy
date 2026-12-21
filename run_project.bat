@echo off
title Cropy - Smart Agriculture System
color 0A
cd /d "%~dp0"

echo ========================================================
echo       Starting Cropy Smart Agriculture System
echo ========================================================
echo.
echo Launching Backend (5000) and Frontend (8080)...
echo.

"%~dp0venv\Scripts\python.exe" run.py

pause
