@echo off
echo Starting Anime Chatroom...

:: Backend
start "Backend (port 8000)" cmd /k "cd /d %~dp0 && call venv\Scripts\activate && cd backend && uvicorn app:app --reload --port 8000"

timeout /t 2 /nobreak >nul

:: TTS server
start "TTS Server (port 9000)" cmd /k "cd /d %~dp0 && call venv\Scripts\activate && cd backend && uvicorn tts_server_edge:app --reload --port 9000"

timeout /t 2 /nobreak >nul

:: A2F bridge
start "A2F Bridge (port 9002)" cmd /k "cd /d %~dp0 && call venv\Scripts\activate && cd backend && uvicorn a2f_bridge:app --reload --port 9002"

timeout /t 2 /nobreak >nul

:: Frontend static server (needed to avoid file:// security blocks)
start "Frontend (port 5500)" cmd /k "cd /d %~dp0frontend && python -m http.server 5500"

timeout /t 2 /nobreak >nul

:: Open browser
start "" "http://localhost:5500"

echo.
echo Servers started:
echo   Backend  ^-^> http://127.0.0.1:8000
echo   TTS      ^-^> http://127.0.0.1:9000
echo   A2F      ^-^> http://127.0.0.1:9002
echo   Frontend ^-^> http://localhost:5500
echo.
pause
