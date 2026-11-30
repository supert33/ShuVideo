@echo off
setlocal
cd /d "%~dp0"
py -3 -c "import sys; sys.exit(sys.version_info < (3,11))" >nul 2>nul
if not errorlevel 1 (py -3 app.py %* & pause & exit /b)
python -c "import sys; sys.exit(sys.version_info < (3,11))" >nul 2>nul
if not errorlevel 1 (python app.py %* & pause & exit /b)
set "PRACTICE_PYTHON=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
if exist "%PRACTICE_PYTHON%" (
  "%PRACTICE_PYTHON%" -c "import sys; sys.exit(sys.version_info < (3,11))" >nul 2>nul
  if not errorlevel 1 ("%PRACTICE_PYTHON%" app.py %* & pause & exit /b)
)
echo Python 3.11 or newer was not found. Install Python and try again.
pause
exit /b 1
