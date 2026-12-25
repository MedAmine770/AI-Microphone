@echo off
REM Windows Installation Script
REM Installs AI Clean Mic and sets up virtual microphone

echo AI Clean Mic - Windows Installation
echo ====================================

REM Check for administrator privileges
net session >nul 2>&1
if %errorLevel% neq 0 (
    echo This script requires administrator privileges.
    echo Please run as Administrator.
    pause
    exit /b 1
)

REM Get script directory
set SCRIPT_DIR=%~dp0
set PROJECT_DIR=%SCRIPT_DIR%..

echo Project directory: %PROJECT_DIR%

REM Install Python dependencies
echo.
echo Installing Python dependencies...
cd /d "%PROJECT_DIR%"
python -m pip install --upgrade pip
python -m pip install -r requirements.txt

REM Install virtual audio driver (if available)
if exist "%PROJECT_DIR%\virtual_mic\windows\install_driver.bat" (
    echo.
    echo Installing virtual audio driver...
    cd /d "%PROJECT_DIR%\virtual_mic\windows"
    call install_driver.bat
) else (
    echo.
    echo Note: Virtual audio driver not found. Using loopback mode.
)

REM Create desktop shortcut
echo.
echo Creating desktop shortcut...
set SHORTCUT=%USERPROFILE%\Desktop\AI Clean Mic.lnk"
set TARGET=%PROJECT_DIR%\app\main.py
set WORKDIR=%PROJECT_DIR%

REM Create shortcut using PowerShell
powershell -Command "$WshShell = New-Object -ComObject WScript.Shell; $Shortcut = $WshShell.CreateShortcut('%SHORTCUT%'); $Shortcut.TargetPath = 'python'; $Shortcut.Arguments = '\"%TARGET%\"'; $Shortcut.WorkingDirectory = '%WORKDIR%'; $Shortcut.IconLocation = 'python.exe,0'; $Shortcut.Save()"

echo.
echo Installation complete!
echo.
echo To run AI Clean Mic:
echo   1. Double-click the desktop shortcut
echo   2. Or run: python "%PROJECT_DIR%\app\main.py"
echo.
pause

