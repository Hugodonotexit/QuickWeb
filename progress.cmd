@echo off
setlocal
call "%~dp0env.cmd"
cd /d "%~dp0chromium\src"
call siso ps -C out\Baseline %*
