@echo off
chcp 65001 >nul
title Antigravity Accelerator
cd /d "%~dp0"

where node.exe >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js not found. Please install Node.js from https://nodejs.org/
    pause
    exit /b 1
)

node.exe "%~dp0index.js" --start

pause
