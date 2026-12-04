# Zero-conf HTTP browser for Vivaldi / Chrome

A toolbar popup that lists every device on the local network that advertises a
web interface via Bonjour/mDNS (`_http._tcp`), and opens it on click.

Browser extensions can't send mDNS multicast themselves, so a small native
messaging host (`host/zeroconf_host.py`) does the browsing and returns JSON to
the extension. On macOS it uses the built-in `dns-sd` tool; on Windows it uses
the `zeroconf` Python package, which the Windows installer sets up.

## Install (macOS)

### 1. Register the helper (once)

Download the project (on GitHub: **Code → Download ZIP**, then unzip it somewhere
it can stay, since moving it later breaks the registration), or `git clone` it.

Open **Terminal**, type `cd ` (with a space), drag the project folder from Finder
into the Terminal window, and press Enter. Then run:

```sh
./install.sh
```

Expected output: `Installed for Vivaldi` (plus `Installed for Google/Chrome` if Chrome is installed).

### 2. Load the extension into Vivaldi

1. Type `vivaldi://extensions` in the address bar and press Enter.
2. Turn on **Developer mode** (switch in the top-right corner).
3. Click **Load unpacked**.
4. Select the `extension` folder inside `zero-conf for Vivaldi`, then click **Select**.
5. The card "Zero-conf HTTP browser" appears. Its ID should be
   `nkneakelhbclnhofolmpciandgmadeki`.

### 3. Use it

1. The extension's button appears in Vivaldi's toolbar. If you can't see it,
   right-click the toolbar, choose **Customize toolbar**, and drag it in.
2. Click it. After about 3 seconds the list of devices appears.
3. If macOS asks whether Vivaldi may find devices on your local network,
   click **Allow**.

### Troubleshooting

| Message / symptom | Fix |
|---|---|
| "Specified native messaging host not found" | Step 1 wasn't run, or the folder was moved. Re-run `./install.sh`, then restart Vivaldi. |
| "Access to the specified native messaging host is forbidden" | The extension ID differs from the one above. Make sure you loaded the `extension` folder itself. |
| Empty list | Check **System Settings → Privacy & Security → Local Network** and enable Vivaldi. |
| Check the helper on its own | `./host/zeroconf_host.py --test` should print a list of devices. |

After editing the extension's files, click the ↻ (reload) icon on its card in `vivaldi://extensions`.

## Install (Windows)

Not yet tested on a real Windows PC — please report what happens.

### 1. Install Python (once)

If you don't have Python 3, install it from <https://www.python.org/downloads/>.
In the installer, tick **Add python.exe to PATH**.

### 2. Get the project

On GitHub, click **Code → Download ZIP** and unzip it somewhere it can stay
(e.g. `Documents`), since moving it later breaks the registration. Or `git clone` it.

### 3. Register the helper (once)

1. Open the project folder in File Explorer.
2. Click the address bar, type `powershell`, and press Enter. A PowerShell
   window opens in that folder.
3. Paste this and press Enter:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install.ps1
   ```
4. It sets up Python's `zeroconf` package in `host\.venv`, registers the helper
   for Vivaldi, Chrome and Edge, and runs a test search.
5. If **Windows Firewall** asks about Python, tick **Private networks** and click
   **Allow**. If the test then found 0 devices, run the command again.

You should end with `Found N device(s).`

### 4. Load the extension

Same as macOS step 2 above. In Edge, use `edge://extensions` and turn on
**Allow extensions from other stores** if asked.

### Uninstall (Windows)

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall
```

## Usage

- Type to filter by name, IP, hostname or B&O serial; Enter opens the first match.
- Click opens in a new tab (⌘/Ctrl-click opens it in the background).
- Hover a row for buttons:
  - **IP** / **Host**: copy the IP address or `.local` hostname.
  - **PHC**: B&O devices only; opens the serial number in PHC.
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

- Moving this folder breaks the host path; re-run `install.sh` / `install.ps1`.
- Test the host without the browser: `./host/zeroconf_host.py --test`
  (Windows: `host\zeroconf_host.bat --test`).
- Force a discovery backend with `ZEROCONF_BACKEND=dns-sd` or `=zeroconf`.
