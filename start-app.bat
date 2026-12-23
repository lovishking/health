@echo off
setlocal
cd /d "%~dp0"
title RT-HDSS Startup

if exist ".venv\Scripts\python.exe" set "PATH=%CD%\.venv\Scripts;%PATH%"
call :backend_ready
if errorlevel 1 (
  where python.exe >nul 2>nul
  if errorlevel 1 (
    echo Python 3.11+ is required. Install the backend dependencies first.
    goto failed
  )
  echo Starting backend...
  start "RT-HDSS Backend" cmd.exe /d /k python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload --reload-dir backend
) else (
  echo Backend is already running.
)

call :frontend_ready
if errorlevel 1 (
  where npm.cmd >nul 2>nul
  if errorlevel 1 (
    echo Install Node.js and npm first.
    goto failed
  )
  if not exist "frontend\node_modules\.bin\vite.cmd" (
    echo Run npm install in the frontend folder first.
    goto failed
  )
  echo Starting frontend...
  start "RT-HDSS Frontend" /D "%CD%\frontend" cmd.exe /d /k npm.cmd run dev -- --port 5173 --strictPort
) else (
  echo Frontend is already running.
)

echo Waiting for both services...
for /l %%i in (1,1,30) do (
  call :backend_ready && call :frontend_ready && goto ready
  ping.exe -n 2 127.0.0.1 >nul
)
echo Startup timed out. Check the server windows and ports 8000 and 5173.
:failed
pause
exit /b 1

:ready
echo Dashboard ready at http://localhost:5173
if not defined RT_HDSS_NO_BROWSER start "" "http://localhost:5173"
exit /b 0

:backend_ready
curl.exe --noproxy "*" -fs --max-time 2 http://127.0.0.1:8000/ | findstr.exe /L /C:"RT-HDSS" >nul
exit /b %errorlevel%

:frontend_ready
curl.exe --noproxy "*" -fs --max-time 2 http://127.0.0.1:5173/ | findstr.exe /L /C:"RT-HDSS" >nul
exit /b %errorlevel%
