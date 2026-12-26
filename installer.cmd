@echo off
rem Builds the installer: installer.cmd [outdir] [jobs]      Result: QuickWebSetup.exe in this folder.
setlocal
set "OUTD=%~1"
if "%OUTD%"=="" set OUTD=Baseline
del "%~dp0QuickWebSetup.exe" 2>nul
call "%~dp0build.cmd" %OUTD% "%~2" mini_installer || exit /b 1
copy /y "%~dp0chromium\src\out\%OUTD%\mini_installer.exe" "%~dp0QuickWebSetup.exe" >nul || exit /b 1
echo Built %~dp0QuickWebSetup.exe
