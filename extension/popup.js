const HOST = "dk.cklit.zeroconf";
const listEl = document.getElementById("list");
const statusEl = document.getElementById("status");
const emptyEl = document.getElementById("empty");
const filterEl = document.getElementById("filter");
let services = [];

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", isError);
}

function setLoading(on) {
  document.body.classList.toggle("loading", on);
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

// Stable color per device name.
function hueFor(name) {
  let h = 2166136261;
  for (const c of name) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  const HUES = [4, 28, 45, 95, 145, 175, 200, 220, 340]; // distinct, evenly spread
  return HUES[h % HUES.length];
}

function initialFor(name) {
  const m = name.match(/[A-Za-z0-9]/);
  return m ? m[0].toUpperCase() : "?";
}

// Bang & Olufsen serial number (8 digits), or null for other devices.
// Sources: the jid TXT record ("type.item.SERIAL@products.bang-olufsen.com")
// or the hostname, which B&O devices end with "-SERIAL.local".
function boSerial(s) {
  const jid = (s.txt || {}).jid || "";
  const m = jid.match(/^\d+\.\d+\.(\d{8})@products\.bang-olufsen\.com$/i)
         || s.host.match(/^(?:beo|blc)[a-z0-9-]*-(\d{8})\.local$/i);
  return m ? m[1] : null;
}

const IS_MAC = /Mac/i.test(navigator.platform);

const PHC_URL = "https://phc.bang-olufsen.com/product/";

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}

const ICONS = {
  check: ["m5 12 5 5 9-10"],
};

function svgIcon(name, size = 14) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: size, height: size, fill: "none",
      stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" }))
    svg.setAttribute(k, v);
  for (const d of ICONS[name]) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

let statusTimer;
async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    setStatus("Couldn't copy to clipboard", true);
    return;
  }
  if (button) {
    const label = button.dataset.label;
    button.replaceChildren(svgIcon("check", 12), label);
    button.classList.add("done");
    clearTimeout(button._timer);
    button._timer = setTimeout(() => { button.replaceChildren(label); button.classList.remove("done"); }, 1200);
  }
  setStatus(`Copied ${text}`);
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => render(), 1500);
}

function render() {
  const q = filterEl.value.trim().toLowerCase();
  const valid = services.filter(s => urlFor(s));
  const shown = valid.filter(s =>
    !q || [s.name, s.host, s.ip, boSerial(s)].some(v => v && v.toLowerCase().includes(q)));

  listEl.replaceChildren(...shown.map(s => {
    const li = document.createElement("li");
    const a = el("a");
    a.href = urlFor(s);
    a.title = Object.entries(s.txt || {}).map(([k, v]) => `${k}=${v}`).join("\n") || a.href;
    a.addEventListener("click", e => {
      e.preventDefault();
      chrome.tabs.create({ url: a.href, active: !(e.metaKey || e.ctrlKey) });
    });

    const avatar = el("div", "avatar", initialFor(s.name));
    avatar.style.setProperty("--hue", hueFor(s.name));

    const info = el("div", "info");
    info.append(el("div", "name", s.name),
                el("div", "addr", s.ip ? `${s.ip} · ${s.host}` : s.host));

    a.append(avatar, info);
    if (s.port !== 80) a.append(el("span", "port", `:${s.port}`));
    // Copy buttons; keyboard users use ⌘C (IP) / ⇧⌘C (hostname) on the focused row.
    const actions = el("div", "actions");
    const copyBtn = (label, value, kind) => {
      const b = el("button", "copy-btn", label);
      b.dataset.label = label;
      b.dataset.kind = kind;
      b.title = `Copy ${value}`;
      b.setAttribute("aria-label", `Copy ${value}`);
      b.tabIndex = -1;
      b.addEventListener("click", () => copyText(value, b));
      return b;
    };
    if (s.ip) actions.append(copyBtn("IP", s.ip, "ip"));
    actions.append(copyBtn("Host", s.host, "host"));
    const serial = boSerial(s);
    if (serial) {
      const phc = el("button", "copy-btn phc-btn", "PHC");
      phc.title = `Open serial ${serial} in PHC (${IS_MAC ? "⌘" : "Ctrl+"}click: background tab)`;
      phc.setAttribute("aria-label", `Open ${serial} in PHC`);
      phc.tabIndex = -1;
      phc.addEventListener("click", e =>
        chrome.tabs.create({ url: PHC_URL + serial, active: !(e.metaKey || e.ctrlKey) }));
      actions.append(phc);
      a.dataset.serial = serial;
    }
    a.dataset.ip = s.ip || "";
    a.dataset.host = s.host;
    li.append(a, actions);
    return li;
  }));

  emptyEl.hidden = shown.length > 0 || document.body.classList.contains("loading") && !valid.length;
  emptyEl.textContent = valid.length ? `Nothing matches “${filterEl.value}”` : "No devices found";

  if (valid.length) {
    setStatus(q ? `${shown.length} of ${valid.length} devices` : `${valid.length} devices`);
  }
}

function browse() {
  setLoading(true);
  if (!services.length) setStatus("Searching…");
  chrome.runtime.sendNativeMessage(HOST, { cmd: "browse", type: "_http._tcp", seconds: 3 }, resp => {
    setLoading(false);
    if (chrome.runtime.lastError) {
      setStatus(`Helper not reachable — run ${IS_MAC ? "install.sh" : "install.cmd"}`, true);
      emptyEl.hidden = services.length > 0;
      emptyEl.textContent = chrome.runtime.lastError.message;
      return;
    }
    if (!resp || !resp.ok) {
      setStatus(`Search failed: ${resp && resp.error}`, true);
      return;
    }
    services = resp.services;
    chrome.storage.local.set({ services });
    render();
  });
}

// Show the last result instantly, then refresh in the background.
chrome.storage.local.get("services", ({ services: cached }) => {
  if (cached && cached.length && !services.length) {
    services = cached;
    render();
  }
});

filterEl.addEventListener("input", render);
filterEl.addEventListener("keydown", e => {
  if (e.key === "Enter") listEl.querySelector("a")?.click();
  if (e.key === "ArrowDown") { e.preventDefault(); listEl.querySelector("a")?.focus(); }
});
listEl.addEventListener("keydown", e => {
  const a = document.activeElement;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c" && a?.dataset.host) {
    e.preventDefault();
    const kind = e.shiftKey || !a.dataset.ip ? "host" : "ip";
    copyText(a.dataset[kind], a.parentElement.querySelector(`.copy-btn[data-kind="${kind}"]`));
    return;
  }
  const links = [...listEl.querySelectorAll("a")];
  const i = links.indexOf(document.activeElement);
  if (e.key === "ArrowDown" && i < links.length - 1) { e.preventDefault(); links[i + 1].focus(); }
  if (e.key === "ArrowUp") { e.preventDefault(); (i > 0 ? links[i - 1] : filterEl).focus(); }
});
document.getElementById("refresh").addEventListener("click", browse);
browse();
