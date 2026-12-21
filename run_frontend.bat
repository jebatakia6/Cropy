@echo off
title Cropy - Frontend Server (Port 8080)
color 0E
cd /d "%~dp0frontend"
echo ========================================================
echo  Starting Frontend Server on http://127.0.0.1:8080
echo ========================================================
..\venv\Scripts\python.exe -m http.server 8080
pause
