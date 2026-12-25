@echo off
rem usage: build.cmd [outdir] [jobs] [target]
call "%~dp0env.cmd"
if not defined vs2026_install set "vs2026_install=C:\Program Files\Microsoft Visual Studio\18\Community"
set "OUTD=%~1"
if "%OUTD%"=="" set OUTD=Baseline
set "JOBS=%~2"
if "%JOBS%"=="" set JOBS=20
set "TGT=%~3"
if "%TGT%"=="" set TGT=chrome
cd /d "%~dp0chromium\src"
rem Not autoninja.bat, because that reports success when the build tool crashes.
call "%~dp0depot_tools\python-bin\python3.bat" "%~dp0depot_tools\autoninja.py" -C out\%OUTD% -j %JOBS% %TGT%
if not "%ERRORLEVEL%"=="0" exit /b 1
rem An installer would do this: let Windows' strictest sandbox read the program. PlayReady runs in it.
icacls out\%OUTD% /grant *S-1-15-2-2:(OI)(CI)(RX) /Q >nul
exit /b 0
