@echo off
rem Brings in the security fixes for the Chromium version that QuickWeb is based on. Never moves to a new major version by itself.
rem   update.cmd check         Is there an update, and do the patches still apply? Changes nothing.
rem   update.cmd               Update, build and test.
rem   update.cmd to VERSION    The same, to a given version.
rem   update.cmd finish        Carry on after a failed build or test.
rem   update.cmd back          Return the source to the version before the update.
setlocal
call "%~dp0env.cmd"
if not defined vs2026_install set "vs2026_install=C:\Program Files\Microsoft Visual Studio\18\Community"
node "%~dp0update.mjs" %*
exit /b %ERRORLEVEL%
