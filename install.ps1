# Windows installer for the zero-conf native messaging host (per-user, no admin needed).
#
#   powershell -ExecutionPolicy Bypass -File .\install.ps1             # install / repair
#   powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall  # remove registration
#
# Sets up a private Python environment with the 'zeroconf' package in host\.venv,
# writes the host manifest, and registers it for Vivaldi, Chrome and Edge.
param([switch]$Uninstall)
$ErrorActionPreference = "Stop"

$HostName = "dk.cklit.zeroconf"
$ExtId    = "nkneakelhbclnhofolmpciandgmadeki"   # fixed by the "key" in extension\manifest.json
$HostDir  = Join-Path $PSScriptRoot "host"
$Venv     = Join-Path $HostDir ".venv"
$VenvPy   = Join-Path $Venv "Scripts\python.exe"
$Manifest = Join-Path $HostDir "$HostName.json"
$RegKeys  = @(
  "HKCU:\Software\Vivaldi\NativeMessagingHosts\$HostName",
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName"
)

if ($Uninstall) {
  foreach ($k in $RegKeys) { if (Test-Path $k) { Remove-Item $k -Force } }
  if (Test-Path $Manifest) { Remove-Item $Manifest -Force }
  Write-Host "Unregistered. You can now delete the folder (including host\.venv)." -ForegroundColor Green
  exit 0
}

# 1. Find Python 3 (the Microsoft Store stub in WindowsApps doesn't count).
function Find-Python {
  $py = Get-Command py -ErrorAction SilentlyContinue
  if ($py) { return @($py.Source, "-3") }
  $p = Get-Command python -ErrorAction SilentlyContinue
  if ($p -and $p.Source -notlike "*\WindowsApps\*") { return @($p.Source) }
  return $null
}

if (-not (Test-Path $VenvPy)) {
  $python = Find-Python
  if (-not $python) {
    Write-Host "Python 3 was not found." -ForegroundColor Red
    Write-Host "Install it from https://www.python.org/downloads/ (tick 'Add python.exe to PATH'),"
    Write-Host "then run this installer again."
    exit 1
  }
  Write-Host "Creating Python environment in host\.venv ..."
  $exe = $python[0]; $pyArgs = @($python | Select-Object -Skip 1)
  & $exe @pyArgs -m venv $Venv
  if ($LASTEXITCODE -ne 0) { throw "Creating the Python environment failed." }
}

Write-Host "Installing the 'zeroconf' package ..."
& $VenvPy -m pip install --quiet --disable-pip-version-check --upgrade zeroconf
if ($LASTEXITCODE -ne 0) { throw "Installing 'zeroconf' failed (are you online?)." }

# 2. Host manifest (UTF-8 without BOM).
$json = [ordered]@{
  name            = $HostName
  description     = "Zero-conf _http._tcp browser"
  path            = (Join-Path $HostDir "zeroconf_host.bat")
  type            = "stdio"
  allowed_origins = @("chrome-extension://$ExtId/")
} | ConvertTo-Json
[System.IO.File]::WriteAllText($Manifest, $json, (New-Object System.Text.UTF8Encoding $false))

# 3. Registry: each browser looks under its own key; writing all three is harmless.
foreach ($k in $RegKeys) {
  New-Item -Path $k -Value $Manifest -Force | Out-Null
}
Write-Host "Registered for Vivaldi, Chrome and Edge." -ForegroundColor Green

# 4. Test run. The first run may show a Windows Firewall prompt for Python:
#    allow it on private networks, otherwise no devices will be found.
Write-Host ""
Write-Host "Test search (if Windows Firewall asks about Python, click Allow) ..."
$out = & (Join-Path $HostDir "zeroconf_host.bat") --test
try {
  $found = ConvertFrom-Json ($out | Out-String)   # don't pipe into @(): PS 5.1 would nest the array
  $count = if ($null -eq $found) { 0 } else { @($found).Count }
  Write-Host ("Found {0} device(s)." -f $count) -ForegroundColor Green
  if ($count -eq 0) {
    Write-Host "None found: if you just allowed the firewall prompt, run the installer once more."
  }
} catch {
  Write-Host "Test search failed:" -ForegroundColor Yellow
  Write-Host $out
}
Write-Host ""
Write-Host "Next: load the 'extension' folder in vivaldi://extensions (Developer mode -> Load unpacked)."
