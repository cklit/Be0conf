#!/usr/bin/python3
"""Native messaging host: browses mDNS/DNS-SD for _http._tcp services.

Used on macOS (Windows uses zeroconf_host.ps1 instead). Discovery uses macOS's
built-in dns-sd tool, or the cross-platform `zeroconf` package when dns-sd is
missing (e.g. Linux).
Set ZEROCONF_BACKEND=dns-sd or =zeroconf to force one.

Protocol (Chrome native messaging): each message is a 4-byte native-endian
length followed by UTF-8 JSON, on stdin/stdout.

Request:  {"cmd": "browse", "type": "_http._tcp", "seconds": 3}
Response: {"ok": true, "services": [{name, host, port, ip, path, txt}, ...]}
"""
import ipaddress
import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, wait

DNS_SD = shutil.which("dns-sd") or ("/usr/bin/dns-sd" if os.path.exists("/usr/bin/dns-sd") else None)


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


def browse(svc_type, seconds):
    default = "dns-sd" if DNS_SD and sys.platform != "win32" else "zeroconf"
    backend = os.environ.get("ZEROCONF_BACKEND") or default
    raw = browse_dns_sd(svc_type, seconds) if backend == "dns-sd" else browse_zeroconf(svc_type, seconds)

    for s in raw:
        path = s["txt"].get("path", "/") or "/"
        s["path"] = path if path.startswith("/") else "/" + path
    # Only plain .local names are ever resolved: those go over mDNS on the LAN.
    # Any other name would be a unicast DNS query leaving the network.
    raw = [s for s in raw if LOCAL_HOST_RE.fullmatch(s["host"])]
    resolve_ips([s for s in raw if not s.get("ip")])
    result = [s for s in raw if is_safe(s)]
    result.sort(key=lambda s: s["name"].lower())
    return result


def browse_dns_sd(svc_type, seconds):
    proc = subprocess.Popen([DNS_SD, "-Z", svc_type, "local."],
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    time.sleep(seconds)
    proc.terminate()
    out = proc.communicate(timeout=2)[0]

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


def browse_zeroconf(svc_type, seconds):
    try:
        from zeroconf import IPVersion, ServiceBrowser, ServiceListener, Zeroconf
    except ImportError:
        raise RuntimeError("No mDNS backend: install Bonjour, or run the installer "
                           "to set up the 'zeroconf' Python package")

    full_type = svc_type + ".local."
    names = set()

    class Listener(ServiceListener):
        def add_service(self, zc, type_, name):
            names.add(name)

        def update_service(self, zc, type_, name):
            names.add(name)

        def remove_service(self, zc, type_, name):
            pass

    zc = Zeroconf(ip_version=IPVersion.V4Only)
    try:
        ServiceBrowser(zc, full_type, Listener())
        time.sleep(seconds)

        def info_for(name):
            info = zc.get_service_info(full_type, name, timeout=2000)
            if not info or not info.server:
                return None
            txt = {}
            for k, v in (info.properties or {}).items():
                k = k.decode("utf-8", "replace") if isinstance(k, bytes) else str(k)
                v = v.decode("utf-8", "replace") if isinstance(v, bytes) else ("" if v is None else str(v))
                if k:
                    txt[k] = v
            addrs = info.parsed_addresses(IPVersion.V4Only)
            label = name[: -len("." + full_type)] if name.endswith("." + full_type) else name
            return {"name": label, "host": info.server.rstrip("."), "port": info.port,
                    "ip": addrs[0] if addrs else None, "txt": txt}

        with ThreadPoolExecutor(max_workers=16) as pool:
            return [r for r in pool.map(info_for, sorted(names)) if r]
    finally:
        zc.close()


LOCAL_HOST_RE = re.compile(r"[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*\.local", re.IGNORECASE)


def is_safe(s):
    """Only keep services that point at the local network.

    mDNS is unauthenticated: any device can advertise a SRV target such as
    'evil.com' or 'user@evil.com' under a friendly name. Require a plain
    '.local' hostname, and if it resolved, a private/link-local address.
    """
    if not LOCAL_HOST_RE.fullmatch(s["host"]):
        return False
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
    if sys.platform == "win32":  # keep the length-prefixed protocol byte-exact
        import msvcrt
        msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
        msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)
    while True:
        msg = read_message()
        if msg is None:
            return
        try:
            if msg.get("cmd") == "browse":
                svc_type = msg.get("type", "_http._tcp")
                if not re.fullmatch(r"_[A-Za-z0-9-]+\._(tcp|udp)", svc_type):
                    raise ValueError("bad service type: " + svc_type)
                seconds = min(max(float(msg.get("seconds", 3)), 0.5), 15)
                send_message({"ok": True, "services": browse(svc_type, seconds)})
            else:
                send_message({"ok": False, "error": "unknown cmd"})
        except Exception as e:  # report instead of dying silently
            send_message({"ok": False, "error": str(e)})


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--test":
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # Windows consoles
        print(json.dumps(browse("_http._tcp", 3), indent=2, ensure_ascii=False))
    else:
        main()
