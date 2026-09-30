# Running STN Downloader Pro as Desktop Software

This project is a **[Wails v2](https://wails.io/)** application — a Go backend bundled with a
web-based UI that runs inside a **native desktop window** (using the OS's built-in WebView).

> **Important:** This is *not* a website. You do **not** open `localhost` in a browser.
> Wails compiles everything into a single executable that opens its own application window,
> just like any other desktop program (VLC, VS Code, etc.). The frontend is *embedded inside*
> the binary — the `http://localhost:34115` address you may see only exists in dev mode for
> debugging, and the `localhost:9981` server is just the internal bridge the browser extension
> talks to. Neither is how you "use" the app.

---

## 1. Install Prerequisites (one time)

You need these installed on your PC before building:

| Tool | Purpose | Install |
|------|---------|---------|
| **Go** 1.23+ | Compiles the backend | `sudo snap install go --classic` — or from [go.dev/dl](https://go.dev/dl/) |
| **Node.js** 16+ & npm | Builds the frontend UI | `sudo apt install nodejs npm` — or from [nodejs.org](https://nodejs.org) |
| **Wails CLI** v2.12+ | Bundles Go + UI into a desktop binary | `go install github.com/wailsapp/wails/v2/cmd/wails@latest` |
| **yt-dlp** | Needed for video/YouTube downloads | `pip install yt-dlp` |

### Linux desktop libraries (needed to render the native window)

On Debian/Ubuntu:

```bash
```

### Make sure the tools are on your PATH

`go install` puts `wails` in `~/go/bin`. Add it to your PATH if `wails version` isn't found:

```bash
export PATH="$PATH:$(go env GOPATH)/bin"
# make it permanent:
echo 'export PATH="$PATH:$(go env GOPATH)/bin"' >> ~/.bashrc
```

### Verify everything is ready

```bash
go version        # go1.23+
node --version    # v16+
wails version     # v2.12+
yt-dlp --version  # any recent version
```

You can also run Wails' own environment check, which tells you if anything is missing:

```bash
wails doctor
```

---

## 2. Get the Project Ready (one time)

From the project root (`stndownloader/`):

```bash
# Download Go dependencies
go mod download

# Install frontend dependencies
cd frontend
npm install
cd ..
```

---

## 3A. Build the Desktop App (recommended — this is the "real" program)

This produces a standalone native executable you can run — and share — like any desktop app.

```bash
wails build
```

The finished program appears in `build/bin/`:

| Your OS | File produced | How to launch |
|---------|---------------|---------------|
| **Linux** | `build/bin/stndownloader` | `./build/bin/stndownloader` or double-click it in your file manager |
| **macOS** | `build/bin/stndownloader.app` | double-click, or `open build/bin/stndownloader.app` |
| **Windows** | `build/bin/stndownloader.exe` | double-click the `.exe` |

So on this Linux PC:

```bash
./build/bin/stndownloader
```

A native application window titled **"STN Downloader Pro"** opens. That's the desktop software.
No browser, no localhost — just the app window.

> **Tip:** The built binary is fully self-contained (the UI is embedded inside it). You can copy
> `build/bin/stndownloader` anywhere on your machine and run it directly. Only external tools like
> `yt-dlp` still need to be installed for video downloads to work.

---

## 3B. Run in Development Mode (while editing the code)

If you're changing the code and want live hot-reload:

```bash
wails dev
```

This still opens the **same native desktop window** — it just also enables hot-reload and
attaches dev tools. (The `http://localhost:34115` URL it prints is only for inspecting/debugging
in a browser; you don't need it to use the app.)

---

## Making it launch like a normal installed app (Linux)

If you want it in your applications menu / launcher instead of running from the terminal:

1. Build it (step 3A), then move the binary somewhere permanent:
   ```bash
   sudo cp build/bin/stndownloader /usr/local/bin/stndownloader
   ```
2. Create a desktop entry `~/.local/share/applications/stndownloader.desktop`:
   ```ini
   [Desktop Entry]
   Name=STN Downloader Pro
   Exec=/usr/local/bin/stndownloader
   Icon=/usr/local/bin/stndownloader
   Type=Application
   Categories=Network;Utility;
   Terminal=false
   ```
3. It now shows up in your app menu and can be pinned to the dock/taskbar.

---

## Quick Reference

```bash
# First-time setup
go mod download
cd frontend && npm install && cd ..

# Build the desktop app
wails build

# Run it
./build/bin/stndownloader
```

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `wails: command not found` | Add Go bin to PATH: `export PATH="$PATH:$(go env GOPATH)/bin"` |
| Build fails about `gtk`/`webkit` | Install the Linux desktop libs (see step 1) |
| Window opens but video downloads fail | Install/upgrade yt-dlp: `pip install -U yt-dlp` |
| Not sure what's missing | Run `wails doctor` |
| App won't start after moving it | It's self-contained; make sure it's executable: `chmod +x stndownloader` |
