# Windows installer for the Be0conf native messaging host (per-user, no admin,
# nothing downloaded). Run it by double-clicking install.cmd / uninstall.cmd.
#
# Writes the host manifests and registers them for Chromium-based browsers (Edge, Chrome, Vivaldi) and
# Firefox. The
# host itself (host\zeroconf_host.ps1) sends the mDNS query itself (plain .NET, no extras).
param([switch]$Uninstall)
$ErrorActionPreference = "Stop"

$HostName = "dk.cklit.zeroconf"
$ExtId    = "nkneakelhbclnhofolmpciandgmadeki"   # fixed by the "key" in extension\manifest.json
$FirefoxId = "zeroconf@cklit.dk"                 # gecko.id set by firefox/build.sh
$HostDir  = Join-Path $PSScriptRoot "host"
$Manifest = Join-Path $HostDir "$HostName.json"
$FirefoxManifest = Join-Path $HostDir "$HostName.firefox.json"   # Firefox wants allowed_extensions
$FirefoxRegKey = "HKCU:\Software\Mozilla\NativeMessagingHosts\$HostName"
$RegKeys  = @(
  "HKCU:\Software\Vivaldi\NativeMessagingHosts\$HostName",
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName"
)

if ($Uninstall) {
  foreach ($k in $RegKeys + $FirefoxRegKey) { if (Test-Path $k) { Remove-Item $k -Force } }
  foreach ($f in $Manifest, $FirefoxManifest) { if (Test-Path $f) { Remove-Item $f -Force } }
  Write-Host "Removed. You can now delete the folder." -ForegroundColor Green
  exit 0
}

# Files from a downloaded ZIP are marked as "from the internet"; clear that so
# Windows doesn't block the helper when the browser starts it.
Get-ChildItem -Path $PSScriptRoot -Recurse -File | Unblock-File -ErrorAction SilentlyContinue

# 1. Host manifests (UTF-8 without BOM): one for Chromium browsers, one for
#    Firefox, which names the allowed add-on differently.
function Write-HostManifest($Path, $AllowKey, $AllowValue) {
  $m = [ordered]@{
    name        = $HostName
    description = "Be0conf helper"
    path        = (Join-Path $HostDir "zeroconf_host.bat")
    type        = "stdio"
  }
  $m[$AllowKey] = @($AllowValue)
  $json = ConvertTo-Json -InputObject $m
  [System.IO.File]::WriteAllText($Path, $json, (New-Object System.Text.UTF8Encoding $false))
}
Write-HostManifest $Manifest "allowed_origins" "chrome-extension://$ExtId/"
Write-HostManifest $FirefoxManifest "allowed_extensions" $FirefoxId

# 2. Registry: each browser looks under its own key; writing all of them is harmless.
foreach ($k in $RegKeys) {
  New-Item -Path $k -Value $Manifest -Force | Out-Null
}
New-Item -Path $FirefoxRegKey -Value $FirefoxManifest -Force | Out-Null
Write-Host "Registered the helper for Edge, Chrome, Vivaldi and Firefox." -ForegroundColor Green

# 3. Test search, exactly as the browser will run it.
Write-Host ""
Write-Host "Searching the network for devices (a few seconds) ..."
# With "Stop", PowerShell 5.1 turns any stderr line from the helper into a
# terminating error, so relax it for this call and keep errors as plain text.
$ErrorActionPreference = "Continue"
$out = & (Join-Path $HostDir "zeroconf_host.bat") --test 2>&1 | ForEach-Object { "$_" }
$ErrorActionPreference = "Stop"
try {
  $found = ConvertFrom-Json ($out | Out-String)   # don't pipe into @(): PS 5.1 would nest the array
  $count = if ($null -eq $found) { 0 } else { @($found).Count }
  Write-Host ("Found {0} device(s)." -f $count) -ForegroundColor Green
} catch {
  Write-Host "The test search failed:" -ForegroundColor Yellow
  Write-Host ($out | Out-String)
  Write-Host "Please send this message to the author."
  exit 1
}
Write-Host ""
Write-Host "Done! Last step: load the 'extension' folder in your browser:"
Write-Host "  edge://, chrome:// or vivaldi://extensions  ->  Developer mode on  ->  Load unpacked"
