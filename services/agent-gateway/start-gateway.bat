@echo off
set "PATH=C:\Program Files\nodejs;%PATH%"
set "NODE_ENV=production"
set "LOGFILE=C:\Users\iokit\gateway.log"
cd /d "C:\Users\iokit\solana-trading-agent-stack\services\agent-gateway"

REM Load .env file into environment
for /f "usebackq tokens=1,* delims==" %%a in (".env") do (
    set "%%a=%%b"
)

echo [%date% %time%] === Gateway batch starting === >> "%LOGFILE%" 2>&1
echo CWD: %CD% >> "%LOGFILE%" 2>&1
echo Node: >> "%LOGFILE%" 2>&1
"C:\Program Files\nodejs\node.exe" --version >> "%LOGFILE%" 2>&1

:LOOP
echo [%date% %time%] Starting Agent Gateway... >> "%LOGFILE%" 2>&1
"C:\Program Files\nodejs\node.exe" "C:\Users\iokit\solana-trading-agent-stack\node_modules\.pnpm\tsx@4.21.0\node_modules\tsx\dist\cli.mjs" src/index.ts >> "%LOGFILE%" 2>&1
echo [%date% %time%] Gateway stopped (exit code %ERRORLEVEL%). Restarting in 5s... >> "%LOGFILE%" 2>&1
timeout /t 5 /nobreak >nul
goto LOOP
