@echo off
setlocal
pushd "%~dp0" || goto failed

where node.exe >nul 2>&1
if errorlevel 1 goto need_node
where npm.cmd >nul 2>&1
if errorlevel 1 goto need_node

if not exist "node_modules\vite\package.json" (
  echo Installing TabSnap dependencies...
  call npm ci
  if errorlevel 1 goto startup_failed
)

echo Starting TabSnap. Leave this window open while using the app.
call npm run dev -- --open
if errorlevel 1 goto startup_failed
popd
exit /b 0

:need_node
echo Install Node.js 22.12 or later, then run this launcher again.
goto startup_failed

:startup_failed
popd
:failed
echo TabSnap could not start. See the message above.
pause
exit /b 1
