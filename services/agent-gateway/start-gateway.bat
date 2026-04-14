@echo off
:LOOP
echo [%date% %time%] Starting Agent Gateway...
cd /d "%~dp0"
call npx tsx src/index.ts
echo [%date% %time%] Gateway stopped. Restarting in 5 seconds...
timeout /t 5 /nobreak >nul
goto LOOP
