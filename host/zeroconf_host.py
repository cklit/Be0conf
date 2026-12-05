#!/usr/bin/python3
"""Native messaging host: browses mDNS/DNS-SD for _http._tcp services.

macOS only (Windows uses zeroconf_host.ps1). Discovery uses macOS's built-in
dns-sd tool, so nothing needs installing.

Protocol (Chrome native messaging): each message is a 4-byte native-endian
length followed by UTF-8 JSON, on stdin/stdout.

Request:  {"cmd": "browse", "type": "_http._tcp", "seconds": 3,
           "alsoTypes": ["_bangolufsen._tcp", "_beoremote._tcp"]}   (optional)
Response: {"ok": true, "alsoTypes": [...],
           "services": [{name, host, port, ip, path, txt, also}, ...]}
          where "also" lists the alsoTypes the service's host advertises too.

Request:  {"cmd": "reboot", "ip": "10.0.0.5", "platform": "mozart" | "ase"}
Response: {"ok": true, "status": 200}   or {"ok": false, "error": "..."}
"""
import ipaddress
import json
import re
import socket
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, wait

DNS_SD = "/usr/bin/dns-sd"
SERVICE_TYPE_RE = re.compile(r"_[A-Za-z0-9-]+\._(tcp|udp)")


def unescape(s):
    """dns-sd escapes non-printables as \\DDD (decimal) and specials as \\X."""
    return re.sub(r"\\(\d{3}|.)",
                  lambda m: chr(int(m.group(1))) if m.group(1).isdigit() else m.group(1),
                  s)


def split_name(full, svc_type):
    """'Living\\032Room._http._tcp' -> 'Living Room'."""
    suffix = "." + svc_type
    if full.endswith(suffix):
        full = full[: -len(suffix)]
    return unescape(full)


def browse(svc_type, seconds, also_types=()):
    """Browse svc_type; also browse also_types and tag each service with the
    ones its host advertises (e.g. "_bangolufsen._tcp" marks a Mozart product)."""
    types = [svc_type] + [t for t in also_types if t != svc_type]
    found = browse_dns_sd(types, seconds)
    raw = found.get(svc_type, [])
    also_hosts = {t: {x["host"].lower() for x in found.get(t, [])} for t in also_types}
    for s in raw:
        s["also"] = [t for t in also_types if s["host"].lower() in also_hosts[t]]
        path = s["txt"].get("path", "/") or "/"
        s["path"] = path if path.startswith("/") else "/" + path
    # Only plain .local names are ever resolved: those go over mDNS on the LAN.
    # Any other name would be a unicast DNS query leaving the network.
    raw = [s for s in raw if LOCAL_HOST_RE.fullmatch(s["host"])]
    resolve_ips([s for s in raw if not s.get("ip")])
    result = [s for s in raw if is_safe(s)]
    result.sort(key=lambda s: s["name"].lower())
    return result


def browse_dns_sd(types, seconds):
    """Returns {type: [raw service, ...]}; all types are browsed in parallel."""
    procs = {t: subprocess.Popen([DNS_SD, "-Z", t, "local."],
                                 stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
             for t in types}
    time.sleep(seconds)
    for proc in procs.values():
        proc.terminate()
    return {t: parse_zone(proc.communicate(timeout=2)[0], t) for t, proc in procs.items()}


def parse_zone(out, svc_type):
    """Parses `dns-sd -Z` zone-file output into raw services."""
    services = {}
    for line in out.splitlines():
        parts = line.split(None, 2)
        if len(parts) < 3:
            continue
        key, rtype, rest = parts
        if rtype == "SRV":
            f = rest.split()
            if len(f) < 4:
                continue
            svc = services.setdefault(key, {"txt": {}})
            svc["name"] = split_name(key, svc_type)
            svc["port"] = int(f[2])
            svc["host"] = unescape(f[3]).rstrip(".")
        elif rtype == "TXT":
            svc = services.setdefault(key, {"txt": {}})
            for item in re.findall(r'"((?:[^"\\]|\\.)*)"', rest):
                item = unescape(item)
                if not item:
                    continue
                k, _, v = item.partition("=")
                svc["txt"][k] = v

    return [s for s in services.values() if "host" in s]


LOCAL_HOST_RE = re.compile(r"[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*\.local", re.IGNORECASE)


def is_safe(s):
    """Only keep services that point at the local network.

    mDNS is unauthenticated: any device can advertise a SRV target such as
    'evil.com' or 'user@evil.com' under a friendly name. browse() already
    dropped everything but plain '.local' hostnames (before resolving them);
    here the resolved address must also be private/link-local.
    """
    if s.get("ip"):
        addr = ipaddress.ip_address(s["ip"])
        if not (addr.is_private or addr.is_link_local):
            return False
    return 0 < s["port"] < 65536


def resolve_ips(services, timeout=2.0):
    def lookup(host):
        try:
            infos = socket.getaddrinfo(host, None, socket.AF_INET, socket.SOCK_STREAM)
            return infos[0][4][0] if infos else None
        except OSError:
            return None

    pool = ThreadPoolExecutor(max_workers=16)
    futures = {pool.submit(lookup, s["host"]): s for s in services}
    wait(futures, timeout=timeout)
    for fut, s in futures.items():
        s["ip"] = fut.result() if fut.done() else None
    pool.shutdown(wait=False)


# Reboot requests per B&O platform. URL and body are fixed here; the extension
# only chooses the platform and the device's IP.
REBOOT = {
    "mozart": ("http://{ip}/api/v1/state/reboot", None),
    "ase": ("http://{ip}:8080/BeoDevice/powerManagement/standby",
            {"standby": {"powerState": "reboot"}}),
}


def reboot(ip, platform):
    if platform not in REBOOT:
        raise ValueError("unknown platform: " + str(platform))
    addr = ipaddress.ip_address(str(ip))
    if addr.version != 4 or not (addr.is_private or addr.is_link_local):
        raise ValueError("not a local IPv4 address: " + str(ip))
    url, body = REBOOT[platform]
    # No body at all for Mozart: http.client then sends just "Content-Length: 0".
    req = urllib.request.Request(url.format(ip=addr), method="PUT",
                                 data=json.dumps(body).encode() if body is not None else None)
    if body is not None:
        req.add_header("Content-Type", "application/json")
    # Never via a proxy: a system proxy could route the request off the LAN.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(req, timeout=5) as resp:
            return resp.status
    except urllib.error.HTTPError as e:
        raise RuntimeError("device answered HTTP %d" % e.code)
    except (urllib.error.URLError, OSError) as e:
        raise RuntimeError("no answer from device (%s)" % getattr(e, "reason", e))


def read_message():
    raw = sys.stdin.buffer.read(4)
    if len(raw) < 4:
        return None
    (length,) = struct.unpack("=I", raw)
    return json.loads(sys.stdin.buffer.read(length).decode("utf-8"))


def send_message(obj):
    data = json.dumps(obj).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("=I", len(data)) + data)
    sys.stdout.buffer.flush()


def main():
    while True:
        msg = read_message()
        if msg is None:
            return
        try:
            if msg.get("cmd") == "browse":
                svc_type = msg.get("type", "_http._tcp")
                seconds = min(max(float(msg.get("seconds", 3)), 0.5), 15)
                also = [str(t) for t in (msg.get("alsoTypes") or [])][:4]
                for t in [svc_type] + also:
                    if not SERVICE_TYPE_RE.fullmatch(t):
                        raise ValueError("bad service type: " + t)
                # "alsoTypes" in the reply tells the extension the tags are supported
                send_message({"ok": True, "services": browse(svc_type, seconds, also),
                              "alsoTypes": also})
            elif msg.get("cmd") == "reboot":
                send_message({"ok": True, "status": reboot(msg.get("ip"), msg.get("platform"))})
            else:
                send_message({"ok": False, "error": "unknown cmd"})
        except Exception as e:  # report instead of dying silently
            send_message({"ok": False, "error": str(e)})


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--test":
        print(json.dumps(browse("_http._tcp", 3, ["_bangolufsen._tcp", "_beoremote._tcp"]),
                         indent=2, ensure_ascii=False))
    else:
        main()
