@echo off
rem Launcher for the native messaging host on Windows (browsers cannot start .py files).
"%~dp0.venv\Scripts\python.exe" -I "%~dp0zeroconf_host.py" %*
