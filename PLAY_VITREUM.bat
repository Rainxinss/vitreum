@echo off
title VITREUM - Local Game Server
cd /d D:\VITREUM
echo Starting VITREUM on http://localhost:4173 ...
start "" http://localhost:4173
call npm.cmd run preview -- --port 4173 --host 127.0.0.1
pause
