@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Instale Node.js 24 LTS antes de iniciar el portal.
  pause
  exit /b 1
)
if not exist node_modules\nodemailer\package.json (
  call npm ci
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
echo Abra http://localhost:3000 una vez iniciado el servidor.
call npm start
pause
