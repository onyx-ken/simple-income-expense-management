@echo off
setlocal
set "NODE_ENV=production"
set "ET_AM_MDB_DIR=%~dp0backend\mdb"
start "" "%~dp0dist_electron\settlement-20261204\win-unpacked\IncomeAndSependManagerApp.exe"
endlocal
