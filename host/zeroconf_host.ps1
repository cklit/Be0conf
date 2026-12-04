# Native messaging host for Windows: lists _http._tcp (DNS-SD/mDNS) services
# using Windows' built-in device discovery. No Python or extra packages needed.
# Requires Windows PowerShell 5.1 (powershell.exe), which ships with Windows 10/11.
#
# Protocol: 4-byte little-endian length + UTF-8 JSON on stdin/stdout.
#   Request:  {"cmd": "browse", "type": "_http._tcp", "seconds": 3}
#   Response: {"ok": true, "services": [{name, host, port, ip, path, txt}, ...]}
#
# Test from a console:  powershell -ExecutionPolicy Bypass -File zeroconf_host.ps1 --test
param([Parameter(ValueFromRemainingArguments = $true)] $Rest)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# ---------------------------------------------------------------- discovery

# Returns raw services: @{ name; host; port; ips = string[]; txt = string[] }
function Get-RawServices([string]$ServiceType, [double]$Seconds) {
  if ($env:ZEROCONF_MOCK) {   # for testing off-Windows
    return @(Get-Content $env:ZEROCONF_MOCK -Raw | ConvertFrom-Json)
  }

  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Devices.Enumeration.DeviceInformation, Windows.Devices.Enumeration, ContentType = WindowsRuntime]

  $aqs = 'System.Devices.AepService.ProtocolId:="{4526e8c1-8aac-4153-9b16-55e86ada0e54}" AND ' +
         'System.Devices.Dnssd.Domain:="local" AND ' +
         "System.Devices.Dnssd.ServiceName:=`"$ServiceType`""
  $props = [System.Collections.Generic.List[string]]@(
    'System.Devices.Dnssd.InstanceName', 'System.Devices.Dnssd.HostName',
    'System.Devices.Dnssd.PortNumber', 'System.Devices.Dnssd.TextAttributes',
    'System.Devices.IpAddress')
  $kind = [Windows.Devices.Enumeration.DeviceInformationKind]::AssociationEndpointService

  # Don't use FindAllAsync: it only returns once Windows considers the search
  # "complete", which for mDNS can be never. Instead run a watcher for a fixed
  # time and keep whatever answered.
  $watcher = [Windows.Devices.Enumeration.DeviceInformation]::CreateWatcher($aqs, $props, $kind)
  $src = 'zeroconf-' + [guid]::NewGuid().ToString('N')
  $null = Register-ObjectEvent -InputObject $watcher -EventName Added   -SourceIdentifier "$src-added"
  $null = Register-ObjectEvent -InputObject $watcher -EventName Updated -SourceIdentifier "$src-updated"
  try {
    $watcher.Start()
    Start-Sleep -Milliseconds ([int]($Seconds * 1000))
    $status = $watcher.Status
    if ($status -ne [Windows.Devices.Enumeration.DeviceWatcherStatus]::Aborted) { $watcher.Stop() }

    # Event args: SourceArgs = (watcher, DeviceInformation | DeviceInformationUpdate)
    $devices = [ordered]@{}
    foreach ($e in @(Get-Event -SourceIdentifier "$src-added" -ErrorAction SilentlyContinue)) {
      $d = $e.SourceArgs[1]; $devices[$d.Id] = $d
    }
    foreach ($e in @(Get-Event -SourceIdentifier "$src-updated" -ErrorAction SilentlyContinue)) {
      $u = $e.SourceArgs[1]; if ($devices.Contains($u.Id)) { $devices[$u.Id].Update($u) }
    }
  } finally {
    Unregister-Event -SourceIdentifier "$src-added"   -ErrorAction SilentlyContinue
    Unregister-Event -SourceIdentifier "$src-updated" -ErrorAction SilentlyContinue
    Get-Event | Where-Object { $_.SourceIdentifier -like "$src-*" } | Remove-Event
  }
  if ($status -eq [Windows.Devices.Enumeration.DeviceWatcherStatus]::Aborted -and -not $devices.Count) {
    throw 'Windows device discovery failed (is network discovery turned off?)'
  }

  foreach ($d in $devices.Values) {
    $p = $d.Properties
    @{
      name = if ($p['System.Devices.Dnssd.InstanceName']) { [string]$p['System.Devices.Dnssd.InstanceName'] } else { $d.Name }
      host = [string]$p['System.Devices.Dnssd.HostName']
      port = [int]$p['System.Devices.Dnssd.PortNumber']
      ips  = @($p['System.Devices.IpAddress'])
      txt  = @($p['System.Devices.Dnssd.TextAttributes'])
    }
  }
}

# ---------------------------------------------------------------- filtering
# Same rules as zeroconf_host.py: mDNS is unauthenticated, so only keep
# services pointing at a plain .local hostname and a private/link-local IPv4.

function Test-LocalIPv4([string]$ip) {
  $a = $null
  if (-not [System.Net.IPAddress]::TryParse($ip, [ref]$a)) { return $false }
  if ($a.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork) { return $false }
  $b = $a.GetAddressBytes()
  return ($b[0] -eq 10) -or ($b[0] -eq 127) -or
         ($b[0] -eq 172 -and $b[1] -ge 16 -and $b[1] -le 31) -or
         ($b[0] -eq 192 -and $b[1] -eq 168) -or
         ($b[0] -eq 169 -and $b[1] -eq 254)
}

function Get-Services([string]$ServiceType, [double]$Seconds) {
  $seen = @{}
  $out = New-Object System.Collections.Generic.List[object]
  foreach ($r in Get-RawServices $ServiceType $Seconds) {
    $hostName = ([string]$r.host).TrimEnd('.')
    if ($hostName -and $hostName -notmatch '\.') { $hostName += '.local' }   # bare name -> name.local
    if ($hostName -notmatch '^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*\.local$') { continue }
    $port = [int]$r.port
    if ($port -le 0 -or $port -ge 65536) { continue }

    $ipv4 = @($r.ips | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' })
    $ip = $null
    if ($ipv4.Count) {
      $ip = $ipv4 | Where-Object { Test-LocalIPv4 $_ } | Select-Object -First 1
      if (-not $ip) { continue }   # only public addresses: drop
    }

    $txt = [ordered]@{}
    foreach ($item in $r.txt) {
      if (-not $item) { continue }
      $k, $v = ([string]$item).Split('=', 2)
      if ($k) { $txt[$k] = if ($null -ne $v) { $v } else { '' } }
    }
    $path = if ($txt['path']) { [string]$txt['path'] } else { '/' }
    if (-not $path.StartsWith('/')) { $path = '/' + $path }

    $name = if ($r.name) { [string]$r.name } else { $hostName }
    $key = "$name|$hostName|$port"
    if ($seen.ContainsKey($key)) { continue }   # one entry per network interface otherwise
    $seen[$key] = $true

    $out.Add([ordered]@{ name = $name; host = $hostName; port = $port; ip = $ip; path = $path; txt = $txt })
  }
  return , @($out | Sort-Object { $_.name.ToLowerInvariant() })
}

# ---------------------------------------------------------------- messaging

$stdin = [Console]::OpenStandardInput()
$stdout = [Console]::OpenStandardOutput()

function Read-Exact([int]$n) {
  $buf = New-Object byte[] $n
  $off = 0
  while ($off -lt $n) {
    $r = $stdin.Read($buf, $off, $n - $off)
    if ($r -le 0) { return $null }
    $off += $r
  }
  return , $buf
}

function Send-Message($obj) {
  $json = ConvertTo-Json -InputObject $obj -Depth 6 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  $stdout.Write([BitConverter]::GetBytes([int]$bytes.Length), 0, 4)
  $stdout.Write($bytes, 0, $bytes.Length)
  $stdout.Flush()
}

if ($Rest -contains '--test') {
  $list = Get-Services '_http._tcp' 3
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  ConvertTo-Json -InputObject $list -Depth 6
  exit 0
}

while ($true) {
  $hdr = Read-Exact 4
  if ($null -eq $hdr) { break }
  $body = Read-Exact ([BitConverter]::ToInt32($hdr, 0))
  if ($null -eq $body) { break }
  try {
    $msg = [System.Text.Encoding]::UTF8.GetString($body) | ConvertFrom-Json
    if ($msg.cmd -ne 'browse') { Send-Message @{ ok = $false; error = 'unknown cmd' }; continue }
    $type = if ($msg.type) { [string]$msg.type } else { '_http._tcp' }
    if ($type -notmatch '^_[A-Za-z0-9-]+\._(tcp|udp)$') { throw "bad service type: $type" }
    $secs = if ($msg.seconds) { [Math]::Min([Math]::Max([double]$msg.seconds, 0.5), 15) } else { 3 }
    Send-Message @{ ok = $true; services = (Get-Services $type $secs) }
  } catch {
    Send-Message @{ ok = $false; error = $_.Exception.Message }
  }
}
