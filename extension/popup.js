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

// BeoVision Harmony / Eclipse TVs have a settings page on port 8081.
// Match the hostname ("BeoVision-Eclipse-…") or, for TVs whose hostname is just
// "Beovision-<serial>", the advertised name ("BV Eclipse MK2 G1").
function tvSettingsUrl(s) {
  const isTv = /^beovision-(harmony|eclipse)/i.test(s.host)
    || (/^beovision-/i.test(s.host) && /harmony|eclipse/i.test(s.name));
  if (!isTv) return null;
  const url = new URL("http://localhost/settings");
  url.hostname = s.ip || s.host;
  url.port = "8081";
  return url.href;
}

// Beosound Theatre serves TV settings on /tvsettings, but only in developer
// mode, so this link is behind an opt-in switch at the bottom of the popup.
function theatreSettingsUrl(s) {
  const isTheatre = /^beosound-theatre/i.test(s.host)
    || (/^beosound-\d{8}\.local$/i.test(s.host) && /theat(re|er)/i.test(s.name));
  if (!isTheatre) return null;
  const url = new URL("http://localhost/tvsettings");
  url.hostname = s.ip || s.host;
  return url.href;
}
let devTheatre = false;   // persisted in chrome.storage.local, off by default
let boOnly = false;       // likewise: hide everything that isn't a B&O product

// B&O product: has a B&O serial, a Beo…/BLC hostname, or a B&O jid.
function isBo(s) {
  return !!boSerial(s) || /^(beo|blc)/i.test(s.host)
    || /@products\.bang-olufsen\.com$/i.test((s.txt || {}).jid || "");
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
    const settingsUrl = tvSettingsUrl(s) || (devTheatre && theatreSettingsUrl(s));
    if (settingsUrl) {
      const tv = el("button", "copy-btn icon-only");
      tv.append(svgIcon("gear", 13));
      tv.title = `Open TV settings: ${settingsUrl} (${IS_MAC ? "⌘" : "Ctrl+"}click: background tab)`;
      tv.setAttribute("aria-label", "Open TV settings");
      tv.tabIndex = -1;
      tv.addEventListener("click", e =>
        chrome.tabs.create({ url: settingsUrl, active: !(e.metaKey || e.ctrlKey) }));
      actions.append(tv);
    }
    a.dataset.ip = s.ip || "";
    a.dataset.host = s.host;
    li.append(a, actions);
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
chrome.storage.local.get(["services", "devTheatre", "boOnly"], ({ services: cached, devTheatre: dev, boOnly: bo }) => {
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
  chrome.tabs.create({ url: PHC_URL + snEl.value });
  window.close();
});
snEl.addEventListener("keydown", e => {
  if (e.key === "ArrowDown") { e.preventDefault(); filterEl.focus(); }
});
browse();
