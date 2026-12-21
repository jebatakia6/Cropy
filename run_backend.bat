@echo off
title Cropy - Backend Server (Port 5000)
color 0B
cd /d "%~dp0backend"
echo ========================================================
echo  Starting Flask Backend Server on http://127.0.0.1:5000
echo ========================================================
..\venv\Scripts\python.exe app.py
pause
