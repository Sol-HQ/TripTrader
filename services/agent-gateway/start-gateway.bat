@echo off
set PATH=C:\Program Files\nodejs;%PATH%
set NODE_ENV=production

:LOOP
echo [%date% %time%] Starting Agent Gateway...
cd /d "C:\Users\iokit\solana-trading-agent-stack\services\agent-gateway"
"C:\Users\iokit\solana-trading-agent-stack\services\agent-gateway\node_modules\.bin\tsx.CMD" src/index.ts
echo [%date% %time%] Gateway stopped (exit code %ERRORLEVEL%). Restarting in 5 seconds...
timeout /t 5 /nobreak >nul
goto LOOP
