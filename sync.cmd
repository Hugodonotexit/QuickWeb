@echo off
call "%~dp0env.cmd"
cd /d "%~dp0chromium"
rem Hooks need Visual Studio 2026; run "gclient runhooks" once it is installed
call gclient sync --nohooks --no-history -j 16
exit /b %ERRORLEVEL%
