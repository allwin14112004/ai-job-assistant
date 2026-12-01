@echo off
setlocal enabledelayedexpansion

echo ===================================================
echo             Starting Job-Ready Agent
echo ===================================================
echo.

:: Determine project directory
set "CURRENT_DIR=%~dp0"
if exist "%CURRENT_DIR%job-ready-agent-main\server.js" (
    cd /d "%CURRENT_DIR%job-ready-agent-main"
    goto :CHECK_NODE
)
if exist "%CURRENT_DIR%server.js" (
    cd /d "%CURRENT_DIR%"
    goto :CHECK_NODE
)

echo [ERROR] Could not find server.js!
pause
exit /b 1

:CHECK_NODE
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Node.js is not found in your PATH.
    echo Please install Node.js v20 or later from https://nodejs.org/
    pause
    exit /b 1
)

:CHECK_ENV
if not exist ".env" (
    if exist ".env.example" (
        echo [INFO] .env not found. Creating from .env.example...
        copy ".env.example" ".env" >nul
        echo [INFO] .env created successfully.
    ) else (
        echo [WARNING] Neither .env nor .env.example found.
    )
)

:CHECK_MODULES
if not exist "node_modules" (
    echo [INFO] Dependencies not found. Running npm install...
    call npm install
    if %errorlevel% neq 0 (
        echo [ERROR] npm install failed!
        pause
        exit /b 1
    )
)

:CHECK_OLLAMA
curl -s http://localhost:11434/api/tags >nul 2>nul
if %errorlevel% neq 0 (
    echo [NOTICE] Ollama was not detected running at http://localhost:11434.
    echo If you want local AI evaluation, please launch Ollama or run 'ollama serve'.
    echo.
)

:START_SERVER
start "" powershell -NoProfile -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:5001'"

echo [INFO] Launching server on http://localhost:5001 ...
echo Press Ctrl+C in this window anytime to stop the server.
echo.
call npm start

if %errorlevel% neq 0 (
    echo [ERROR] Server stopped with error code %errorlevel%.
    pause
)
