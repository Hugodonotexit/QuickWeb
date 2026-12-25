@echo off
rem Downloads Chromium's libraries, and changes FFmpeg as described in deps-patches.
call "%~dp0env.cmd"
cd /d "%~dp0chromium"
set "FFMPEG=src\third_party\ffmpeg"
rem The download refuses to replace changed files.
if exist %FFMPEG%\.git git -c core.autocrlf=false -C %FFMPEG% checkout -q -- . || exit /b 1
rem Hooks need Visual Studio 2026; run "gclient runhooks" once it is installed
call gclient sync --nohooks --no-history -j 16
if not "%ERRORLEVEL%"=="0" exit /b 1
git -c core.autocrlf=false -C %FFMPEG% apply "%~dp0deps-patches\ffmpeg.patch" || exit /b 1
exit /b 0
