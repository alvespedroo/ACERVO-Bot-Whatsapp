@echo off
chcp 65001 >nul
title acervo
cd /d "%~dp0"
if not exist temporarios mkdir temporarios

rem Trava: so um acervo ligado por vez (dois na mesma sessao derrubam um ao outro).
rem O Windows solta a trava sozinho quando o bot fecha.
set "ABRIU="
2>nul (
  9>"temporarios\.ligado" call :principal
)
if not defined ABRIU (
  echo.
  echo  o acervo ja esta ligado em outra janela.
  timeout /t 5 /nobreak >nul
)
exit /b 0

:principal
set "ABRIU=1"
echo  verificando dependencias...
call npm install --silent --no-fund --no-audit >nul 2>&1
if errorlevel 1 if not exist node_modules (
  echo.
  echo  Falha na instalacao. Confira se o Node.js 20 ou superior esta instalado.
  pause
  exit /b 0
)

:ligar
cls
node src/index.js
rem Saida 0 = voce fechou. Qualquer outra = caiu: liga de novo sem avisar os grupos.
if "%errorlevel%"=="0" (
  pause
  exit /b 0
)
echo.
echo  o bot caiu. ligando de novo em 30 segundos...
timeout /t 30 /nobreak >nul
type nul > .reinicio-silencioso
goto ligar
