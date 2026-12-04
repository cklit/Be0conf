const HOST = "dk.cklit.zeroconf";
const listEl = document.getElementById("list");
const statusEl = document.getElementById("status");
const filterEl = document.getElementById("filter");
let services = [];

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.className = isError ? "error" : "";
}

// Build the URL structurally so nothing in host/path can change where it points.
function urlFor(s) {
  const url = new URL("http://localhost/");
  url.hostname = s.ip || s.host;
  url.port = String(s.port);
  url.pathname = (s.path || "/").split(/[?#]/)[0];
  if (url.hostname !== (s.ip || s.host).toLowerCase()) return null;
  return url.href;
}

function render() {
  const q = filterEl.value.trim().toLowerCase();
  const shown = services.filter(s => urlFor(s) &&
    (!q || [s.name, s.host, s.ip].some(v => v && v.toLowerCase().includes(q))));
  listEl.replaceChildren(...shown.map(s => {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = urlFor(s);
    a.title = Object.entries(s.txt || {}).map(([k, v]) => `${k}=${v}`).join("\n") || a.href;
    a.addEventListener("click", e => {
      e.preventDefault();
      chrome.tabs.create({ url: a.href, active: !(e.metaKey || e.ctrlKey) });
    });
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = s.name;
    const addr = document.createElement("div");
    addr.className = "addr";
    addr.textContent = `${s.host}  ${s.ip || "?"}:${s.port}`;
    a.append(name, addr);
    li.append(a);
    return li;
  }));
  if (services.length) setStatus(`${shown.length} of ${services.length} services`);
}

function browse() {
  setStatus("Browsing _http._tcp…");
  chrome.runtime.sendNativeMessage(HOST, { cmd: "browse", type: "_http._tcp", seconds: 3 }, resp => {
    if (chrome.runtime.lastError) {
      setStatus(`Native host error: ${chrome.runtime.lastError.message} — run install.sh`, true);
      return;
    }
    if (!resp || !resp.ok) {
      setStatus(`Browse failed: ${resp && resp.error}`, true);
      return;
    }
    services = resp.services;
    chrome.storage.local.set({ services });
    if (!services.length) setStatus("No _http._tcp services found");
    render();
  });
}

// Show the last result instantly, then refresh in the background.
chrome.storage.local.get("services", ({ services: cached }) => {
  if (cached && cached.length && !services.length) {
    services = cached;
    render();
    setStatus(`${cached.length} cached — refreshing…`);
  }
});
filterEl.addEventListener("input", render);
filterEl.addEventListener("keydown", e => {
  if (e.key === "Enter") listEl.querySelector("a")?.click();
});
document.getElementById("refresh").addEventListener("click", browse);
browse();
