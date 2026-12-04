@echo off
rem Launcher for the native messaging host on Windows (browsers cannot start .ps1 files).
%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0zeroconf_host.ps1" %*
