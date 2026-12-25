@echo off
rem usage: build.cmd [outdir] [jobs] [target]
call "%~dp0env.cmd"
if not defined vs2026_install set "vs2026_install=C:\Program Files\Microsoft Visual Studio\18\Community"
set NINJA_SUMMARIZE_BUILD=1
set "OUTD=%~1"
if "%OUTD%"=="" set OUTD=Baseline
set "JOBS=%~2"
if "%JOBS%"=="" set JOBS=20
set "TGT=%~3"
if "%TGT%"=="" set TGT=chrome
cd /d "%~dp0chromium\src"
call autoninja -C out\%OUTD% -j %JOBS% %TGT%
exit /b %ERRORLEVEL%
