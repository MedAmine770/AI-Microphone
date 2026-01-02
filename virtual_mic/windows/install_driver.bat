@echo off
REM Windows Virtual Audio Driver Installer
REM Run as Administrator

echo Installing AI Clean Mic Virtual Audio Driver...

REM Check for administrator privileges
net session >nul 2>&1
if %errorLevel% neq 0 (
    echo Error: This script must be run as Administrator
    pause
    exit /b 1
)

REM Copy driver files
echo Copying driver files...
copy /Y VirtualAudioDriver.dll %WINDIR%\System32\ >nul 2>&1
copy /Y VirtualAudioDriver.inf %WINDIR%\System32\ >nul 2>&1

REM Install driver using pnputil
echo Installing driver...
pnputil /add-driver VirtualAudioDriver.inf /install

if %errorLevel% equ 0 (
    echo Driver installed successfully!
    echo Please restart your computer for changes to take effect.
) else (
    echo Error: Driver installation failed
    pause
    exit /b 1
)

pause

