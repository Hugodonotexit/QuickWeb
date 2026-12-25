@echo off
rem Chromium build environment for this shell only (no global git/PATH changes)
set "PATH=%~dp0depot_tools;%PATH%"
set DEPOT_TOOLS_WIN_TOOLCHAIN=0
set GIT_CONFIG_COUNT=5
set GIT_CONFIG_KEY_0=core.autocrlf
set GIT_CONFIG_VALUE_0=false
set GIT_CONFIG_KEY_1=core.filemode
set GIT_CONFIG_VALUE_1=false
set GIT_CONFIG_KEY_2=core.longpaths
set GIT_CONFIG_VALUE_2=true
set GIT_CONFIG_KEY_3=core.preloadindex
set GIT_CONFIG_VALUE_3=true
set GIT_CONFIG_KEY_4=core.fscache
set GIT_CONFIG_VALUE_4=true
