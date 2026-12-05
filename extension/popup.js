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

let devTheatre = false;   // "Dev. mode" switch; persisted in chrome.storage.local, off by default
let boOnly = false;       // likewise: hide everything that isn't a B&O product

// Native B&O products advertise one of these next to their web interface;
// it also tells the two platforms apart.
const BO_TYPES = ["_bangolufsen._tcp", "_beoremote._tcp"];
const PLATFORM_OF_TYPE = { "_bangolufsen._tcp": "mozart", "_beoremote._tcp": "ase" };
let tagsSupported = false;   // the helper reports "also" tags (older helpers don't)
let boPlatforms = new Map(); // host -> "mozart" | "ase", remembered so a lost reply can't hide a device

function platformOf(s) {
  for (const t of s.also || []) if (PLATFORM_OF_TYPE[t]) return PLATFORM_OF_TYPE[t];
  return boPlatforms.get(s.host.toLowerCase()) || null;
}

function isBo(s) {
  if (tagsSupported) return platformOf(s) !== null;
  // Older helper without tags: fall back to guessing from serial/hostname/jid.
  return !!boSerial(s) || /^(beo|blc)/i.test(s.host)
    || /@products\.bang-olufsen\.com$/i.test((s.txt || {}).jid || "");
}

// TV settings page, matched on the device's name or hostname:
//   ASE    + "BeoVision"                         -> http://<ip>:8081/settings
//   Mozart + "BeoVision" / "Premiere" / "Theatre" -> http://<ip>/tvsettings, only with
//            Dev. mode on (Mozart serves that page only in developer mode)
function settingsUrlFor(s) {
  const text = `${s.name} ${s.host}`;
  const platform = platformOf(s);
  let url = null;
  if (platform === "ase" && /beovision/i.test(text)) {
    url = new URL("http://localhost/settings");
    url.port = "8081";
  } else if (platform === "mozart" && devTheatre && /beovision|premiere|theat(re|er)/i.test(text)) {
    url = new URL("http://localhost/tvsettings");
  }
  if (!url) return null;
  url.hostname = s.ip || s.host;
  return url.href;
}

const IS_MAC = /Mac/i.test(navigator.platform);

const PHC_URL = "https://phc.bang-olufsen.com/product/";

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}

// Opens url in a new tab; ⌘/Ctrl-click keeps it in the background.
function openTab(url, e) {
  chrome.tabs.create({ url, active: !(e && (e.metaKey || e.ctrlKey)) });
}

// Small row button that opens a link (PHC, TV settings).
function linkBtn(className, content, url, what) {
  const b = el("button", `copy-btn ${className}`);
  b.append(content);
  b.title = `${what}: ${url} (${IS_MAC ? "⌘" : "Ctrl+"}click: background tab)`;
  b.setAttribute("aria-label", what);
  b.tabIndex = -1;   // keyboard users open the row itself
  b.addEventListener("click", e => openTab(url, e));
  return b;
}

const ICONS = {
  check: ["m5 12 5 5 9-10"],
  gear: ["M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z",
         "M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"],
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
  const valid = services.filter(s => urlFor(s) && (!boOnly || isBo(s)));
  const shown = valid.filter(s =>
    !q || [s.name, s.host, s.ip, boSerial(s)].some(v => v && v.toLowerCase().includes(q)));

  listEl.replaceChildren(...shown.map(s => {
    const li = document.createElement("li");
    const a = el("a");
    a.href = urlFor(s);
    a.title = Object.entries(s.txt || {}).map(([k, v]) => `${k}=${v}`).join("\n") || a.href;
    a.addEventListener("click", e => { e.preventDefault(); openTab(a.href, e); });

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
    if (serial) actions.append(linkBtn("phc-btn", "PHC", PHC_URL + serial, `Open serial ${serial} in PHC`));
    const settingsUrl = settingsUrlFor(s);
    if (settingsUrl) actions.append(linkBtn("icon-only", svgIcon("gear", 13), settingsUrl, "Open TV settings"));
    a.dataset.ip = s.ip || "";
    a.dataset.host = s.host;
    li.append(a, actions);
    li._service = s;   // for the right-click menu
    li.addEventListener("contextmenu", e => {
      if (!canReboot(s)) return;   // other rows keep the normal menu
      e.preventDefault();
      openMenu(s, e.clientX, e.clientY, a);
    });
    return li;
  }));

  emptyEl.hidden = shown.length > 0 || document.body.classList.contains("loading") && !valid.length;
  emptyEl.textContent = valid.length ? `Nothing matches “${filterEl.value}”`
    : boOnly ? "No B&O devices found" : "No devices found";

  if (valid.length) {
    const scope = boOnly ? " (B&O only)" : "";
    setStatus((q ? `${shown.length} of ${valid.length} devices` : `${valid.length} devices`) + scope);
  }
}

function browse() {
  setLoading(true);
  if (!services.length) setStatus("Searching…");
  chrome.runtime.sendNativeMessage(HOST, { cmd: "browse", type: "_http._tcp", seconds: 3, alsoTypes: BO_TYPES }, resp => {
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
    tagsSupported = Array.isArray(resp.alsoTypes);
    for (const s of services) {
      const p = (s.also || []).map(t => PLATFORM_OF_TYPE[t]).find(Boolean);
      if (p) boPlatforms.set(s.host.toLowerCase(), p);
    }
    chrome.storage.local.set({ services, tagsSupported, boPlatforms: Object.fromEntries(boPlatforms) });
    render();
  });
}

// Show the last result instantly, then refresh in the background.
const devToggle = document.getElementById("devTheatre");

// The Dev. mode footer stays hidden until you scroll past the end of the list.
// A short list can't scroll, so scrolling down while already at the bottom counts too.
const scrollEl = document.getElementById("scroll");
const devFooter = document.getElementById("dev");
const atBottom = () => scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 2;
function revealDev() {
  if (!devFooter.hidden) return;
  devFooter.hidden = false;
  scrollEl.scrollTop = scrollEl.scrollHeight;
}
scrollEl.addEventListener("scroll", () => { if (scrollEl.scrollTop > 0 && atBottom()) revealDev(); });
scrollEl.addEventListener("wheel", e => { if (e.deltaY > 0 && atBottom()) revealDev(); }, { passive: true });
const boToggle = document.getElementById("boOnly");
chrome.storage.local.get(["services", "devTheatre", "boOnly", "tagsSupported", "boPlatforms"],
    ({ services: cached, devTheatre: dev, boOnly: bo, tagsSupported: tags, boPlatforms: known }) => {
  if (!services.length) tagsSupported = tags === true;   // a live result already set it
  for (const [h, p] of Object.entries(known || {})) if (!boPlatforms.has(h)) boPlatforms.set(h, p);
  devTheatre = dev === true;
  devToggle.checked = devTheatre;
  boOnly = bo === true;
  boToggle.checked = boOnly;
  if (cached && cached.length && !services.length) services = cached;
  if (services.length) render();
});
devToggle.addEventListener("change", () => {
  devTheatre = devToggle.checked;
  chrome.storage.local.set({ devTheatre });
  render();
});
boToggle.addEventListener("change", () => {
  boOnly = boToggle.checked;
  chrome.storage.local.set({ boOnly });
  render();
});

filterEl.addEventListener("input", render);
filterEl.addEventListener("keydown", e => {
  if (e.key === "Enter") listEl.querySelector("a")?.click();
  if (e.key === "ArrowDown") { e.preventDefault(); listEl.querySelector("a")?.focus(); }
  if (e.key === "ArrowUp") { e.preventDefault(); snEl.focus(); }
});
listEl.addEventListener("keydown", e => {
  const a = document.activeElement;
  // Menu key / Shift+F10 opens the right-click menu for the focused row
  if ((e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) && a?.parentElement?._service) {
    const s = a.parentElement._service;
    if (canReboot(s)) {
      e.preventDefault();
      const r = a.getBoundingClientRect();
      openMenu(s, r.left + 40, r.bottom - 6, a);
    }
    return;
  }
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

// ---- Right-click menu: Reboot (Mozart / ASE). The helper sends the request:
// it holds the fixed URL and body per platform and only accepts local IPs.
const menuEl = document.getElementById("menu");
let menuReturnFocus = null;

// Never offer Reboot on a BLGW / BLI (BeoLiving Intelligence) home-automation controller.
const NO_REBOOT_RE = /blgw|bli/i;

function canReboot(s) {
  if (NO_REBOOT_RE.test(`${s.name} ${s.host}`)) return false;
  return !!s.ip && (platformOf(s) === "mozart" || platformOf(s) === "ase");
}

function menuButton(label, className, onClick) {
  const b = el("button", className, label);
  b.setAttribute("role", "menuitem");
  b.addEventListener("click", onClick);
  return b;
}

function placeMenu(x, y) {
  menuEl.style.left = "0px"; menuEl.style.top = "0px";
  const { width, height } = menuEl.getBoundingClientRect();
  const maxX = Math.min(innerWidth, document.body.offsetWidth);   // stay inside the popup body
  menuEl.style.left = `${Math.max(6, Math.min(x, maxX - width - 6))}px`;
  menuEl.style.top = `${Math.max(6, Math.min(y, innerHeight - height - 6))}px`;
}

function openMenu(s, x, y, returnFocus) {
  menuReturnFocus = returnFocus;
  menuEl.replaceChildren(
    el("div", "menu-title", s.name),
    menuButton("Reboot…", "menu-item", () => confirmReboot(s)));
  menuEl.hidden = false;
  placeMenu(x, y);
  menuEl.querySelector("button").focus();
}

function confirmReboot(s) {
  const { left, top } = menuEl.getBoundingClientRect();
  const row = el("div", "menu-actions");
  row.append(menuButton("Cancel", "menu-btn", closeMenu),
             menuButton("Reboot", "menu-btn danger", () => { closeMenu(); reboot(s); }));
  menuEl.replaceChildren(el("div", "menu-title", `Reboot ${s.name}?`), row);
  placeMenu(left, top);
  row.firstChild.focus();   // Cancel is the default: Enter twice must not reboot
}

function closeMenu() {
  if (menuEl.hidden) return;
  menuEl.hidden = true;
  menuReturnFocus?.focus();
  menuReturnFocus = null;
}

function reboot(s) {
  setStatus(`Rebooting ${s.name}…`);
  chrome.runtime.sendNativeMessage(HOST, { cmd: "reboot", ip: s.ip, platform: platformOf(s) }, resp => {
    if (chrome.runtime.lastError) setStatus(`Reboot failed: ${chrome.runtime.lastError.message}`, true);
    else if (!resp || !resp.ok) setStatus(`Reboot failed: ${resp && resp.error}`, true);
    else setStatus(`Reboot sent to ${s.name}`);
  });
}

menuEl.addEventListener("keydown", e => {
  const items = [...menuEl.querySelectorAll("button")];
  const i = items.indexOf(document.activeElement);
  if (e.key === "Escape") { e.preventDefault(); closeMenu(); }
  if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
  if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
});
document.addEventListener("mousedown", e => { if (!menuEl.contains(e.target)) closeMenu(); });
document.addEventListener("contextmenu", e => { if (!e.target.closest("li")) closeMenu(); });
scrollEl.addEventListener("scroll", closeMenu);
addEventListener("blur", closeMenu);

// ---- PHC lookup field (top of the popup)
const snEl = document.getElementById("sn");
const countEl = document.getElementById("count");
const goEl = document.getElementById("go");

snEl.addEventListener("input", () => {
  // Keep digits only, so pasted "3555 4320" or "SN: 35554320" works.
  snEl.value = snEl.value.replace(/\D/g, "").slice(0, 8);
  countEl.textContent = `${snEl.value.length}/8`;
  goEl.disabled = snEl.value.length !== 8;
});
document.getElementById("phc").addEventListener("submit", e => {
  e.preventDefault();
  if (!/^\d{8}$/.test(snEl.value)) return;
  openTab(PHC_URL + snEl.value);
  window.close();
});
snEl.addEventListener("keydown", e => {
  if (e.key === "ArrowDown") { e.preventDefault(); filterEl.focus(); }
});
browse();
