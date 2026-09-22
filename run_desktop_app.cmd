@echo off
cd /d "%~dp0"
if not exist ".venv-1\Scripts\pythonw.exe" (
  echo Desktop Python not found: .venv-1\Scripts\pythonw.exe
  pause
  exit /b 1
)
set "PYTHONUTF8=1"
start "" ".venv-1\Scripts\pythonw.exe" "src\desktop_app.py"
