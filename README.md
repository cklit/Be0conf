# Be0conf

A browser extension for Chromium-based browsers like Edge, Chrome and Vivaldi, and for Firefox.

A toolbar popup that lists every device on the local network that advertises a
web interface via Bonjour/mDNS (`_http._tcp`), and opens it on click.

Browser extensions can't send mDNS multicast themselves, so a small native
messaging host does the browsing and returns JSON to
the extension. On macOS it uses the built-in `dns-sd` tool
(`host/zeroconf_host.py`); on Windows, a built-in PowerShell script that
sends the mDNS query itself (`host/zeroconf_host.ps1`). Neither needs anything extra installed.

## Install (macOS)

### 1. Register the helper (once)

Download the project (on GitHub: **Code → Download ZIP**, then unzip it somewhere
it can stay, since moving it later breaks the registration), or `git clone` it.

Open **Terminal**, type `cd ` (with a space), drag the project folder from Finder
into the Terminal window, and press Enter. Then run:

```sh
./install.sh
```

Expected output: one `Installed for …` line per browser found (Edge, Chrome, Vivaldi, Firefox).

### 2. Load the extension into your browser

Works in Chromium-based browsers like Edge, Chrome and Vivaldi.

1. Type `edge://extensions`, `chrome://extensions` or `vivaldi://extensions` in the address bar and press Enter.
2. Turn on **Developer mode** (a switch in the top-right corner; in Edge it's in the left sidebar).
3. Click **Load unpacked**.
4. Select the `extension` folder inside the project folder, then click **Select**.
5. The card "Be0conf" appears. Its ID should be
   `nkneakelhbclnhofolmpciandgmadeki`.

### 3. Use it

1. The extension's button appears in the toolbar, or under the puzzle-piece (Extensions) icon,
   where you can pin it.
2. Click it. After about 3 seconds the list of devices appears.
3. If macOS asks whether your browser may find devices on your local network,
   click **Allow**.

### Troubleshooting

| Message / symptom | Fix |
|---|---|
| "Specified native messaging host not found" | Step 1 wasn't run, or the folder was moved. Re-run `./install.sh`, then restart the browser. |
| "Access to the specified native messaging host is forbidden" | The extension ID differs from the one above. Make sure you loaded the `extension` folder itself. |
| Empty list | Check **System Settings → Privacy & Security → Local Network** and enable your browser. |
| Check the helper on its own | `./host/zeroconf_host.py --test` should print a list of devices. |

After editing the extension's files, click the ↻ (reload) icon on its card on the browser's extensions page.

## Install (Windows)

Nothing to install beyond the extension itself: the helper is a PowerShell
script that ships with the download (Windows 10 or 11).

1. **Download** — on GitHub click **Code → Download ZIP**. Unzip it somewhere it
   can stay (e.g. `Documents`); moving it later means running the installer again.
2. **Install** — open the unzipped folder and double-click **`install.cmd`**.
   - If Windows says *"Windows protected your PC"*, click **More info → Run anyway**.
   - A window shows the result and should end with `Found N device(s)` and `Done!`.
     Press any key to close it.
3. **Load the extension into your browser** (Chromium-based browsers like Edge, Chrome and Vivaldi)
   1. Type `edge://extensions`, `chrome://extensions` or `vivaldi://extensions` in the address bar and press Enter.
   2. Turn on **Developer mode** (a switch in the top-right corner; in Edge it's in the left sidebar).
   3. Click **Load unpacked**.
   4. Select the `extension` folder inside the unzipped folder, then click **Select Folder**.
   5. The card "Be0conf" appears. Its ID should be
      `nkneakelhbclnhofolmpciandgmadeki`.
4. **Use it**
   1. The extension's button appears in the toolbar, or under the puzzle-piece (Extensions)
      icon, where you can pin it.
   2. Click it. After about 3 seconds the list of devices appears.

### Troubleshooting (Windows)

| Message / symptom | Fix |
|---|---|
| "Specified native messaging host not found" | Step 2 wasn't run, or the folder was moved. Double-click `install.cmd` again, then restart the browser. |
| "Access to the specified native messaging host is forbidden" | The extension ID differs from the one above. Make sure you loaded the `extension` folder itself. |
| Empty list | Make sure the network is set to **Private** (Settings → Network & internet → your connection), and that a third-party firewall isn't blocking PowerShell. |
| Check the helper on its own | Double-click `install.cmd` again: it runs a test search and shows the result. |

To remove: double-click **`uninstall.cmd`**, then remove the extension in the browser.

## Install (Firefox)

The helper is the same one as above, and both installers also register it for
Firefox (Firefox 140 or newer).

1. **Install the helper.** On macOS, start Firefox once first, then follow
   *Install (macOS)* step 1. On Windows, follow *Install (Windows)* steps 1–2.
   Already installed it before Firefox support was added? Just run the
   installer again.
2. **Install the add-on.** Download `be0conf-firefox.xpi` from this repo's
   **Releases** page and drag it into a Firefox window, then click **Add**.
3. **Use it.** The button appears in the toolbar (if not: click the puzzle-piece
   button and pin it). On macOS, if asked whether Firefox may find devices on
   your local network, click **Allow**.

Firefox only keeps add-ons that Mozilla has signed. To try it without one, open
`about:debugging` → **This Firefox** → **Load Temporary Add-on**, and pick
`manifest.json` in `dist/firefox` (see below). It's removed when Firefox restarts.

### Building and signing the Firefox add-on (maintainer)

1. Run `./firefox/build.sh`. It copies `extension/` to `dist/firefox/` with a
   Firefox manifest (add-on ID `zeroconf@cklit.dk`, which the installers allow)
   and zips it to `dist/be0conf-firefox-<version>.zip`.
2. On [addons.mozilla.org/developers](https://addons.mozilla.org/developers/),
   choose **Submit a New Add-on → On your own** (unlisted: it never appears in
   the public store) and upload the zip. Signing is automatic and free.
3. Download the signed `.xpi`, rename it `be0conf-firefox.xpi`, and attach it
   to a GitHub release.

For each new version, bump `"version"` in `extension/manifest.json` first:
Mozilla won't sign the same version twice.

## Usage

### PHC lookup (any B&O serial number)

- **Popup:** the **PHC** field at the top has the cursor when the popup opens.
  Type or paste an 8-digit serial number (spaces and other characters are
  ignored) and press Enter.
- **Address bar:** type `phc`, a space, the serial number, and Enter.
- **Shortcut:** Alt+Shift+P opens the popup. Change it at
  `edge://extensions/shortcuts`, `chrome://extensions/shortcuts` or `vivaldi://extensions/shortcuts`.

If you used the separate *PHC Lookup* extension before, remove it: both use the
`phc` address-bar keyword and the same shortcut.

### Devices on the network

- Press ↓ from the PHC field (or click) to get to the device filter.
- Type to filter by name, IP, hostname or B&O serial; Enter opens the first match.
- Click opens in a new tab (⌘/Ctrl-click opens it in the background).
- Hover a row for buttons:
  - **IP** / **Host**: copy the IP address or `.local` hostname.
  - **PHC**: B&O devices only; opens the serial number in PHC.
  - **⚙**: TV settings page.
    - ASE products (`_beoremote._tcp`) with *BeoVision* in the name or hostname:
      `http://<ip>:8081/settings`.
    - Mozart products (`_bangolufsen._tcp`) with *BeoVision*, *Premiere* or *Theatre* in the
      name or hostname: `http://<ip>/tvsettings`, only with **Dev. mode** on, because Mozart only
      serves that page in developer mode. The Dev. mode switch is hidden: scroll down past the
      last device to reveal it. Off by default; the setting is remembered.
- **B&O only** (next to Dev. mode, same hidden footer): lists only native Bang & Olufsen
  products, i.e. devices that also advertise `_bangolufsen._tcp` (Mozart) or `_beoremote._tcp`
  (ASE). Third-party products with a Beo name (e.g. a Beogram) are hidden. A device seen as B&O
  once is remembered, so a lost network reply can't hide it. The status line says *(B&O only)*.
  Off by default; remembered.
- **Reboot**: right-click a B&O device (or press the context-menu key / Shift+F10 on a
  selected row) → **Reboot…** → confirm. Cancel is the default button, so Enter twice does
  nothing. The request is sent by the local helper, only to the device's private IP:
  - Mozart: `PUT http://<ip>/api/v1/state/reboot`
  - ASE: `PUT http://<ip>:8080/BeoDevice/powerManagement/standby` with
    `{"standby": {"powerState": "reboot"}}`

  Other devices keep the browser's normal right-click menu. On Windows, copy the updated
  `host` folder over the old one (no reinstall needed if the path is the same).
- Keyboard: ↓/↑ move through the list, ⌘C / Ctrl+C copies the IP,
  ⇧⌘C / Ctrl+Shift+C copies the hostname.
- Hovering a device's name shows its advertised TXT record.
- The last result is shown instantly while a fresh search runs.

## Notes

- Only services on the local network are shown: the hostname must be a plain
  `.local` name and the address private/link-local. mDNS is unauthenticated,
  so this stops a device from listing itself under a friendly name while
  pointing at an internet host. It can't stop a LAN device from pretending to
  be another LAN device.

- Moving this folder breaks the host path (in every browser); re-run `install.sh` / `install.cmd`.
- Test the host without the browser: `./host/zeroconf_host.py --test`
  (Windows: `host\zeroconf_host.bat --test`).
