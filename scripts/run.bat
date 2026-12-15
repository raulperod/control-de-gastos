@echo off
REM ============================================================================
REM  Control de Gastos Personales - Arranque de la aplicacion
REM  Levanta el servidor local y abre la interfaz en el navegador.
REM ============================================================================
setlocal
cd /d "%~dp0.."
chcp 65001 >nul
title Control de Gastos Personales

REM No basta con que el archivo exista: un entorno copiado de otra computadora
REM conserva el python.exe pero apunta a una ruta que aqui no existe.
backend\.venv\Scripts\python.exe -c "pass" >nul 2>&1
if errorlevel 1 (
    echo.
    echo  [ERROR] El entorno no esta instalado o no funciona en esta computadora.
    echo          Ejecuta primero:  instalar.bat
    echo.
    pause
    exit /b 1
)

if not exist "frontend\dist\index.html" (
    echo.
    echo  [AVISO] La interfaz no esta compilada. Compilando ahora...
    pushd frontend
    call npm run build
    popd
)

REM El puerto sale de FINANZAS_PUERTO, la misma variable que lee el backend. Antes
REM la direccion estaba escrita a mano aqui: con otro puerto, el servidor arrancaba
REM en uno y el navegador se abria en otro.
if not defined FINANZAS_PUERTO set "FINANZAS_PUERTO=8766"
set "DIRECCION=http://127.0.0.1:%FINANZAS_PUERTO%"

REM Antes de arrancar se mira quien tiene el puerto. Otro proyecto local puede
REM estar escuchando en el; antes, el navegador se abria en ese otro programa y
REM mostraba un {"detail":"Not Found"} sin ninguna explicacion.
netstat -ano | findstr /C:":%FINANZAS_PUERTO% " | findstr /C:"LISTENING" >nul
if errorlevel 1 goto arrancar

REM Algo escucha. Si responde con la firma de esta aplicacion, ya estaba abierta:
REM basta con mostrarla. La firma la emite /api/estado; una prueba del backend
REM comprueba que las dos sigan de acuerdo.
curl -s --max-time 3 %DIRECCION%/api/estado | findstr /C:"control-gastos" >nul
if errorlevel 1 goto puerto_ocupado

echo.
echo  La aplicacion ya estaba abierta. Abriendo el navegador en %DIRECCION%
start "" %DIRECCION%
exit /b 0

:puerto_ocupado
echo.
echo  [ERROR] El puerto %FINANZAS_PUERTO% lo esta usando otro programa, no esta aplicacion.
echo.
echo          Cierra ese programa y vuelve a ejecutar run.bat, o arranca en otro puerto:
echo.
echo              set FINANZAS_PUERTO=9010 ^&^& run.bat
echo.
pause
exit /b 1

:arrancar
echo.
echo  ============================================================
echo   Control de Gastos Personales
echo   La aplicacion se abrira en tu navegador.
echo   Direccion: %DIRECCION%
echo.
echo   Para detener el servidor, cierra esta ventana o pulsa Ctrl+C
echo  ============================================================
echo.

REM El navegador se abre cuando el servidor ya responde con su firma, no antes:
REM abrirlo a ciegas mostraba un error de conexion si el servidor tardaba, o la
REM pagina de otro programa si el puerto se ocupaba en el ultimo momento. Se rinde
REM a los 30 segundos para no quedarse esperando a un servidor que no arranco.
start "" /b powershell -NoProfile -Command "for ($i = 0; $i -lt 60; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 '%DIRECCION%/api/estado'; if ($r.Content -like '*control-gastos*') { Start-Process '%DIRECCION%'; break } } catch {}; Start-Sleep -Milliseconds 500 }"

pushd backend
.venv\Scripts\python.exe -m app
set "SALIDA=%errorlevel%"
popd

REM Si el servidor no arranca, la ventana se queda abierta con el error a la vista
REM en vez de cerrarse y dejar al usuario sin saber que paso.
if not "%SALIDA%"=="0" (
    echo.
    echo  [ERROR] El servidor se detuvo con un error. Revisa el mensaje de arriba.
    echo.
    pause
)
exit /b %SALIDA%
