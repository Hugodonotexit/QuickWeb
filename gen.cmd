@echo off
call "%~dp0env.cmd"
if not defined vs2026_install set "vs2026_install=C:\Program Files\Microsoft Visual Studio\18\Community"
cd /d "%~dp0chromium\src"
call gn gen out\Baseline
exit /b %ERRORLEVEL%
