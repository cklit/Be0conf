# Native messaging host for Windows: lists _http._tcp (DNS-SD/mDNS) services.
# Sends the mDNS query itself with plain .NET UDP sockets, so there is nothing
# to install and no dependency on Windows' device discovery.
# Requires Windows PowerShell 5.1 (powershell.exe), which ships with Windows 10/11.
#
# Protocol: 4-byte little-endian length + UTF-8 JSON on stdin/stdout.
#   Request:  {"cmd": "browse", "type": "_http._tcp", "seconds": 3,
#              "alsoTypes": ["_bangolufsen._tcp", "_beoremote._tcp"]}   (optional)
#   Response: {"ok": true, "alsoTypes": [...],
#              "services": [{name, host, port, ip, path, txt, also}, ...]}
#             where "also" lists the alsoTypes the service's host advertises too.
#   Request:  {"cmd": "reboot", "ip": "10.0.0.5", "platform": "mozart" | "ase"}
#   Response: {"ok": true, "status": 200}   or {"ok": false, "error": "..."}
#
# Test from a console:  powershell -ExecutionPolicy Bypass -File zeroconf_host.ps1 --test
param([Parameter(ValueFromRemainingArguments = $true)] $Rest)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# ---------------------------------------------------------------- discovery
# mDNS "legacy unicast" (RFC 6762 section 6.7): a query sent to 224.0.0.251:5353
# from an ordinary port is answered by unicast straight back to that port, with
# the SRV/TXT/A records usually included. That way we never need port 5353,
# which Windows' own mDNS service already holds.

function Get-Key($labels) { (@($labels) -join '.').ToLowerInvariant() }

function Read-U16([byte[]]$b, [int]$p) { (([int]$b[$p]) -shl 8) -bor [int]$b[$p + 1] }

# Reads a (possibly compressed) DNS name. Returns @(labels, positionAfterName).
function Read-Name([byte[]]$b, [int]$p) {
  $labels = New-Object System.Collections.Generic.List[string]
  $end = -1; $hops = 0
  while ($true) {
    if ($p -ge $b.Length) { throw 'truncated name' }
    $len = [int]$b[$p]
    if ($len -eq 0) { if ($end -lt 0) { $end = $p + 1 }; break }
    if (($len -band 0xC0) -eq 0xC0) {
      $hops++
      if ($p + 1 -ge $b.Length -or $hops -gt 32) { throw 'bad name pointer' }
      if ($end -lt 0) { $end = $p + 2 }
      $p = (($len -band 0x3F) -shl 8) -bor [int]$b[$p + 1]
      continue
    }
    if ($p + 1 + $len -gt $b.Length) { throw 'truncated label' }
    $labels.Add([System.Text.Encoding]::UTF8.GetString($b, $p + 1, $len))
    $p += 1 + $len
  }
  return , @($labels.ToArray(), $end)
}

# Questions: list of @(labels, qtype). Class IN.
function New-Query($questions) {
  $ms = New-Object System.IO.MemoryStream
  $u16 = { param($v) $ms.WriteByte([byte](($v -shr 8) -band 0xFF)); $ms.WriteByte([byte]($v -band 0xFF)) }
  & $u16 (Get-Random -Minimum 1 -Maximum 65535)   # id (echoed back in legacy unicast)
  & $u16 0; & $u16 @($questions).Count; & $u16 0; & $u16 0; & $u16 0
  foreach ($q in $questions) {
    foreach ($label in $q[0]) {
      $lb = [System.Text.Encoding]::UTF8.GetBytes($label)
      $ms.WriteByte([byte]$lb.Length); $ms.Write($lb, 0, $lb.Length)
    }
    $ms.WriteByte(0); & $u16 $q[1]; & $u16 1
  }
  return , $ms.ToArray()
}

# Adds the PTR/SRV/TXT/A records of one response to $acc.
function Read-Response([byte[]]$b, $acc) {
  if ($b.Length -lt 12) { return }
  if (-not ((Read-U16 $b 2) -band 0x8000)) { return }   # a query, not a response
  $qd = Read-U16 $b 4
  $rr = (Read-U16 $b 6) + (Read-U16 $b 8) + (Read-U16 $b 10)
  $p = 12
  for ($i = 0; $i -lt $qd; $i++) { $p = (Read-Name $b $p)[1] + 4 }
  for ($i = 0; $i -lt $rr; $i++) {
    $n = Read-Name $b $p; $owner = Get-Key $n[0]; $p = $n[1]
    if ($p + 10 -gt $b.Length) { return }
    $type = Read-U16 $b $p
    $ttl = [BitConverter]::ToUInt32([byte[]]($b[($p + 7)..($p + 4)]), 0)
    $rdlen = Read-U16 $b ($p + 8)
    $rd = $p + 10; $p = $rd + $rdlen
    if ($p -gt $b.Length) { return }
    if ($ttl -eq 0) { continue }   # "goodbye": the service is going away
    switch ($type) {
      12 {  # PTR: service type -> instance
        $t = (Read-Name $b $rd)[0]
        if ($owner -eq $acc.type) { $acc.instances[(Get-Key $t)] = $t }
        elseif ($acc.also.ContainsKey($owner)) { $acc.also[$owner][(Get-Key $t)] = $t }
      }
      33 {  # SRV: instance -> host, port
        $acc.srv[$owner] = @{ host = (Read-Name $b ($rd + 6))[0]; port = Read-U16 $b ($rd + 4) }
      }
      16 {  # TXT: instance -> "key=value" strings
        $items = New-Object System.Collections.Generic.List[string]
        $q = $rd
        while ($q -lt $rd + $rdlen) {
          $l = [int]$b[$q]
          if ($l -gt 0 -and $q + 1 + $l -le $rd + $rdlen) { $items.Add([System.Text.Encoding]::UTF8.GetString($b, $q + 1, $l)) }
          $q += 1 + $l
        }
        $acc.txt[$owner] = $items.ToArray()
      }
      1 {   # A: host -> IPv4
        if ($rdlen -eq 4) {
          if (-not $acc.a.ContainsKey($owner)) { $acc.a[$owner] = New-Object System.Collections.Generic.List[string] }
          $ip = '{0}.{1}.{2}.{3}' -f $b[$rd], $b[$rd + 1], $b[$rd + 2], $b[$rd + 3]
          if (-not $acc.a[$owner].Contains($ip)) { $acc.a[$owner].Add($ip) }
        }
      }
    }
  }
}

# One UDP socket per IPv4 interface, so the query goes out on every network.
function Open-Sockets {
  $group = [System.Net.IPAddress]::Parse('224.0.0.251')
  $socks = New-Object System.Collections.Generic.List[object]
  foreach ($nic in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
    if ($nic.OperationalStatus -ne 'Up' -or $nic.NetworkInterfaceType -eq 'Loopback' -or -not $nic.SupportsMulticast) { continue }
    foreach ($ua in $nic.GetIPProperties().UnicastAddresses) {
      if ($ua.Address.AddressFamily -ne 'InterNetwork') { continue }
      try {
        $s = New-Object System.Net.Sockets.Socket 'InterNetwork', 'Dgram', 'Udp'
        $s.Bind((New-Object System.Net.IPEndPoint $ua.Address, 0))
        $s.SetSocketOption('IP', 'MulticastInterface', $ua.Address.GetAddressBytes())
        $s.SetSocketOption('IP', 'MulticastTimeToLive', 255)
        $socks.Add($s)
      } catch { if ($s) { $s.Close() } }   # e.g. an adapter that can't do multicast: skip it
    }
  }
  if (-not $socks.Count) { throw 'no network connection found' }
  return , $socks
}

function Send-Query($socks, [byte[]]$query) {
  $dest = New-Object System.Net.IPEndPoint ([System.Net.IPAddress]::Parse('224.0.0.251')), 5353
  foreach ($s in $socks) { try { $null = $s.SendTo($query, $dest) } catch { } }
}

# Reads whatever has arrived until $until (a DateTime), or until &$done is true.
function Receive-Until($socks, $acc, [datetime]$until, [scriptblock]$done) {
  $buf = New-Object byte[] 9000
  while ([datetime]::UtcNow -lt $until) {
    $got = $false
    foreach ($s in $socks) {
      while ($s.Available -gt 0) {
        $got = $true
        try {
          $n = $s.Receive($buf)
          $msg = New-Object byte[] $n
          [Array]::Copy($buf, $msg, $n)
          Read-Response $msg $acc
        } catch { }   # malformed packet: ignore it
      }
    }
    if ($done -and (& $done)) { return }
    if (-not $got) { Start-Sleep -Milliseconds 25 }
  }
}

# Returns raw services: @{ name; host; port; ips = string[]; txt = string[]; also = string[] }
# $AlsoTypes are browsed in the same window; "also" lists those whose instances
# live on the same host (e.g. _bangolufsen._tcp marks a Mozart product).
function Get-RawServices([string]$ServiceType, [double]$Seconds, [string[]]$AlsoTypes = @()) {
  if ($env:ZEROCONF_MOCK) {   # for testing without a network
    return @(Get-Content $env:ZEROCONF_MOCK -Raw | ConvertFrom-Json)
  }

  $typeLabels = @($ServiceType.Split('.')) + 'local'
  $acc = @{ type = (Get-Key $typeLabels); instances = @{}; srv = @{}; txt = @{}; a = @{}; also = @{} }
  $alsoKeys = @{}   # typeKey -> "_x._tcp" as requested
  foreach ($t in $AlsoTypes) {
    $k = Get-Key (@($t.Split('.')) + 'local')
    $acc.also[$k] = @{}; $alsoKeys[$k] = $t
  }
  $socks = Open-Sockets
  try {
    # Browse: small Wi-Fi devices drop packets now and then, so ask several
    # times during the window and keep everything that answers.
    $start = [datetime]::UtcNow
    # One PTR query per type (separate packets: some small responders only
    # answer the first question of a multi-question query).
    $ptrQueries = @(, (New-Query @(, @($typeLabels, 12))))
    foreach ($t in $AlsoTypes) { $ptrQueries += , (New-Query @(, @((@($t.Split('.')) + 'local'), 12))) }
    foreach ($f in 0, 0.15, 0.35, 0.6, 0.8) {
      Receive-Until $socks $acc $start.AddMilliseconds($f * $Seconds * 1000) $null
      foreach ($q in $ptrQueries) { Send-Query $socks $q }
    }
    Receive-Until $socks $acc $start.AddMilliseconds($Seconds * 1000) $null

    # Most devices include SRV/TXT/A with their answer; ask for anything missing.
    $missing = {
      foreach ($k in $acc.instances.Keys) {
        if (-not $acc.srv.ContainsKey($k) -or -not $acc.txt.ContainsKey($k)) { return $true }
        if (-not $acc.a.ContainsKey((Get-Key $acc.srv[$k].host))) { return $true }
      }
      foreach ($m in $acc.also.Values) {   # extra types only need SRV (the host)
        foreach ($k in $m.Keys) { if (-not $acc.srv.ContainsKey($k)) { return $true } }
      }
      return $false
    }
    if (& $missing) {
      foreach ($k in @($acc.instances.Keys)) {
        $qs = New-Object System.Collections.Generic.List[object]
        if (-not $acc.srv.ContainsKey($k)) { $qs.Add(@($acc.instances[$k], 33)) }
        if (-not $acc.txt.ContainsKey($k)) { $qs.Add(@($acc.instances[$k], 16)) }
        if ($acc.srv.ContainsKey($k) -and -not $acc.a.ContainsKey((Get-Key $acc.srv[$k].host))) {
          $qs.Add(@($acc.srv[$k].host, 1))
        }
        if ($qs.Count) { Send-Query $socks (New-Query $qs.ToArray()) }
      }
      foreach ($m in $acc.also.Values) {
        foreach ($k in @($m.Keys)) {
          if (-not $acc.srv.ContainsKey($k)) { Send-Query $socks (New-Query @(, @($m[$k], 33))) }
        }
      }
      Receive-Until $socks $acc ([datetime]::UtcNow.AddMilliseconds(1000)) $missing
    }
  } finally {
    foreach ($s in $socks) { $s.Close() }
  }

  # Hosts behind each extra type
  $alsoHosts = @{}
  foreach ($tk in $acc.also.Keys) {
    $set = @{}
    foreach ($k in $acc.also[$tk].Keys) { if ($acc.srv.ContainsKey($k)) { $set[(Get-Key $acc.srv[$k].host)] = $true } }
    $alsoHosts[$alsoKeys[$tk]] = $set
  }

  foreach ($k in $acc.instances.Keys) {
    if (-not $acc.srv.ContainsKey($k)) { continue }   # never told us host/port
    $srv = $acc.srv[$k]
    $hostKey = Get-Key $srv.host
    @{
      name = $acc.instances[$k][0]   # first label = the human-readable instance name
      host = (@($srv.host) -join '.')
      port = $srv.port
      ips  = if ($acc.a.ContainsKey($hostKey)) { $acc.a[$hostKey].ToArray() } else { @() }
      txt  = if ($acc.txt.ContainsKey($k)) { $acc.txt[$k] } else { @() }
      also = [string[]]@($AlsoTypes | Where-Object { $alsoHosts[$_].ContainsKey($hostKey) })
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

function Get-Services([string]$ServiceType, [double]$Seconds, [string[]]$AlsoTypes = @()) {
  $seen = @{}
  $out = New-Object System.Collections.Generic.List[object]
  foreach ($r in Get-RawServices $ServiceType $Seconds $AlsoTypes) {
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

    $also = [string[]]@($r.also | Where-Object { $_ })
    $out.Add([ordered]@{ name = $name; host = $hostName; port = $port; ip = $ip; path = $path; txt = $txt; also = $also })
  }
  return , @($out | Sort-Object { $_.name.ToLowerInvariant() })
}

# ---------------------------------------------------------------- reboot
# URL and body are fixed here; the extension only chooses platform and IP.
$Reboot = @{
  mozart = @{ path = '/api/v1/state/reboot'; port = 80; body = $null }
  ase    = @{ path = '/BeoDevice/powerManagement/standby'; port = 8080; body = '{"standby":{"powerState":"reboot"}}' }
}
if ($env:BE0CONF_TEST_PORT) { foreach ($p in $Reboot.Values) { $p.port = [int]$env:BE0CONF_TEST_PORT } }   # tests only

function Invoke-Reboot([string]$Ip, [string]$Platform) {
  if (-not $Reboot.ContainsKey($Platform)) { throw "unknown platform: $Platform" }
  $addr = $null
  if (-not [System.Net.IPAddress]::TryParse($Ip, [ref]$addr) -or "$addr" -ne $Ip -or -not (Test-LocalIPv4 $Ip)) {
    throw "not a local IPv4 address: $Ip"
  }
  $r = $Reboot[$Platform]
  $req = [System.Net.HttpWebRequest]::Create("http://${Ip}:$($r.port)$($r.path)")
  $req.Method = 'PUT'
  $req.Proxy = $null            # never via a proxy: it could route the request off the LAN
  $req.Timeout = 5000
  $req.AllowAutoRedirect = $false
  if ($r.body) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($r.body)
    $req.ContentType = 'application/json'
    $req.ContentLength = $bytes.Length
    $st = $req.GetRequestStream(); $st.Write($bytes, 0, $bytes.Length); $st.Close()
  } else {
    $req.ContentLength = 0
  }
  try {
    $resp = $req.GetResponse()
    $code = [int]$resp.StatusCode; $resp.Close()
    return $code
  } catch [System.Net.WebException] {
    if ($_.Exception.Response) { throw "device answered HTTP $([int]$_.Exception.Response.StatusCode)" }
    throw "no answer from device ($($_.Exception.Message))"
  }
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
  $list = Get-Services '_http._tcp' 3 @('_bangolufsen._tcp', '_beoremote._tcp')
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
    if ($msg.cmd -eq 'reboot') { Send-Message @{ ok = $true; status = (Invoke-Reboot ([string]$msg.ip) ([string]$msg.platform)) }; continue }
    if ($msg.cmd -ne 'browse') { Send-Message @{ ok = $false; error = 'unknown cmd' }; continue }
    $type = if ($msg.type) { [string]$msg.type } else { '_http._tcp' }
    if ($type -notmatch '^_[A-Za-z0-9-]+\._(tcp|udp)$') { throw "bad service type: $type" }
    $secs = if ($msg.seconds) { [Math]::Min([Math]::Max([double]$msg.seconds, 0.5), 15) } else { 3 }
    $also = [string[]]@($msg.alsoTypes | Where-Object { $_ } | Select-Object -First 4)
    foreach ($t in $also) { if ($t -notmatch '^_[A-Za-z0-9-]+\._(tcp|udp)$') { throw "bad service type: $t" } }
    # "alsoTypes" in the reply tells the extension the tags are supported
    Send-Message @{ ok = $true; services = (Get-Services $type $secs $also); alsoTypes = $also }
  } catch {
    Send-Message @{ ok = $false; error = $_.Exception.Message }
  }
}
