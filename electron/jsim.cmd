@echo off
setlocal
set ELECTRON_RUN_AS_NODE=1
"%~dp0..\jsim.exe" "%~dp0..\resources\app.asar\dist\cli\jsim.mjs" %*
