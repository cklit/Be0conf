# Zero-conf HTTP browser for Vivaldi / Chrome

A toolbar popup that lists every device on the local network that advertises a
web interface via Bonjour/mDNS (`_http._tcp`), and opens it on click.

Browser extensions can't send mDNS multicast themselves, so a small native
messaging host (`host/zeroconf_host.py`) does the browsing using macOS's
built-in `dns-sd` tool and returns JSON to the extension.

## Install (macOS)

### 1. Register the helper (once)

Open **Terminal** and run (the quotes matter, because the folder name has spaces):

```sh
cd "/Users/ckt/GitHub/zero-conf for Vivaldi"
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

## Usage

- Type to filter by name, hostname or IP; Enter opens the first match.
- Click opens in a new tab (⌘-click opens it in the background).
- Hover shows the service's TXT record.
- The last result is shown instantly while a fresh 3-second browse runs.

## Notes

- Only services on the local network are shown: the hostname must be a plain
  `.local` name and the address private/link-local. mDNS is unauthenticated,
  so this stops a device from listing itself under a friendly name while
  pointing at an internet host. It can't stop a LAN device from pretending to
  be another LAN device.

- Moving this folder breaks the host path; re-run `install.sh`.
- Test the host without the browser: `./host/zeroconf_host.py --test`
