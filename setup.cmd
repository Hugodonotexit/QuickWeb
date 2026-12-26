@echo off
rem Downloads Chromium (about 30 GB) next to this file and applies the QuickWeb patches.
setlocal
cd /d "%~dp0"
if exist chromium\src (
  echo chromium\src already exists. Nothing was changed.
  exit /b 1
)
if not exist depot_tools git clone https://chromium.googlesource.com/chromium/tools/depot_tools.git || exit /b 1
if not exist chromium mkdir chromium
copy /y gclient.template chromium\.gclient >nul || exit /b 1
call sync.cmd || exit /b 1
call env.cmd
git -C chromium\src checkout -b quickweb || exit /b 1
for %%p in (patches\*.patch) do git -C chromium\src am "%%~fp" || exit /b 1
call hooks.cmd || exit /b 1
if not exist chromium\src\out\Baseline mkdir chromium\src\out\Baseline
copy /y args.gn chromium\src\out\Baseline\args.gn >nul || exit /b 1
node filterlist.mjs || exit /b 1
call gen.cmd || exit /b 1
echo Ready. Now run: build.cmd
