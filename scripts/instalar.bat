@echo off
REM ============================================================================
REM  Control de Gastos Personales - Instalacion inicial (ejecutar una sola vez)
REM ============================================================================
setlocal
cd /d "%~dp0.."
chcp 65001 >nul

echo.
echo  ============================================================
echo   Instalacion del Sistema de Control de Gastos Personales
echo  ============================================================
echo.

REM --- Verificar que Python este disponible ---------------------------------
python --version >nul 2>&1
if errorlevel 1 (
    echo  [ERROR] No se encontro Python en el sistema.
    echo          Instala Python 3.11 o superior desde https://www.python.org
    echo          y marca la opcion "Add Python to PATH".
    pause
    exit /b 1
)

REM --- Verificar que Node.js este disponible --------------------------------
node --version >nul 2>&1
if errorlevel 1 (
    echo  [ERROR] No se encontro Node.js en el sistema.
    echo          Instalalo desde https://nodejs.org
    pause
    exit /b 1
)

echo  [1/4] Creando el entorno virtual de Python...
REM Un entorno virtual guarda la ruta absoluta del Python que lo creo, asi que
REM deja de servir si la carpeta se copia a otra maquina, a otra unidad o a otra
REM cuenta de usuario (por ejemplo al sincronizarse con OneDrive). No basta con
REM comprobar que exista: hay que comprobar que arranque.
if exist "backend\.venv" (
    backend\.venv\Scripts\python.exe -c "pass" >nul 2>&1
    if errorlevel 1 (
        echo        El entorno existente no funciona en esta computadora.
        echo        Se volvera a crear desde cero.
        rmdir /s /q "backend\.venv"
        if exist "backend\.venv" (
            echo  [ERROR] No se pudo borrar backend\.venv.
            echo          Cierra las ventanas que lo esten usando y vuelve a intentar.
            goto :error
        )
    )
)
if not exist "backend\.venv" (
    python -m venv backend\.venv
    if errorlevel 1 goto :error
)

echo  [2/4] Instalando las dependencias del backend...
backend\.venv\Scripts\python.exe -m pip install --upgrade pip --quiet
if errorlevel 1 goto :error
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements-pruebas.txt --quiet
if errorlevel 1 goto :error

echo  [3/4] Instalando y compilando la interfaz...
pushd frontend
call npm install --silent
if errorlevel 1 (popd & goto :error)
call npm run build
if errorlevel 1 (popd & goto :error)
popd

echo  [4/4] Preparando la base de datos...
pushd backend
call .venv\Scripts\python.exe -m alembic upgrade head
if errorlevel 1 (popd & goto :error)
popd

echo.
echo  ============================================================
echo   Instalacion completada.
echo.
echo   Para usar el sistema, ejecuta:  run.bat
echo.
echo  ============================================================
echo.
pause
exit /b 0

:error
echo.
echo  [ERROR] La instalacion no pudo completarse. Revisa el mensaje anterior.
pause
exit /b 1
