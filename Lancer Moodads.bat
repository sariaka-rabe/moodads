@echo off
chcp 65001 >nul
title Moodads
cd /d "%~dp0"

where py >nul 2>nul
if %errorlevel%==0 (
    py -3 app\main.py
    goto fin
)
where python >nul 2>nul
if %errorlevel%==0 (
    python app\main.py
    goto fin
)

echo.
echo  Python n'est pas installe sur ce PC.
echo  Installe-le depuis https://www.python.org/downloads/
echo  (coche "Add python.exe to PATH" pendant l'installation),
echo  puis relance ce fichier.
echo.

:fin
pause
