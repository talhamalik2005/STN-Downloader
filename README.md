# STN Downloader Pro

> A professional, IDM-style download manager built as a cross-platform desktop application with multi-segment downloading, real-time speed analysis, browser extension support, and YouTube video downloading.

![Version](https://img.shields.io/badge/version-2.0-blue)
![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-brightgreen)
![Go](https://img.shields.io/badge/Go-1.23-00ADD8)
![Wails](https://img.shields.io/badge/Wails-v2.12-purple)

---

## Table of Contents

- [About](#about)
- [Tech Stack](#tech-stack)
- [Features](#features)
- [Screenshots](#screenshots)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Running the Application](#running-the-application)
- [Building for Production](#building-for-production)
- [Architecture](#architecture)
- [Project Structure](#project-structure)
- [How It Works](#how-it-works)
  - [Download Engine](#download-engine)
  - [YouTube / Video Downloads](#youtube--video-downloads)
  - [Browser Extension Bridge](#browser-extension-bridge)
  - [Analysis Page](#analysis-page)
  - [URL Processing Flow](#url-processing-flow)
- [Menu Bar & Toolbar](#menu-bar--toolbar)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [Browser Extension](#browser-extension)
  - [How the Extension Works](#how-the-extension-works)
  - [manifest.json Reference](#manifestjson-reference)
  - [Building the Extension](#building-the-extension)
- [Database](#database)
- [API Reference](#api-reference)
- [Configuration](#configuration)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [License](#license)
- [Author](#author)

---

## About

**STN Downloader Pro** is a full-featured download manager inspired by Internet Download Manager (IDM). It provides multi-segment chunked downloading for maximum speed, YouTube/video downloading via yt-dlp, a real-time speed analysis dashboard with graphs, and a browser extension bridge that lets you send URLs directly from your browser to the desktop app.

The application is built with [Wails v2](https://wails.io/) — a Go framework for building desktop applications with web frontends. The backend is written entirely in Go, and the frontend is a vanilla JavaScript single-page application with no framework dependencies.

---

## Tech Stack

| Layer | Technology | Purpose |
|-------|-----------|---------|
| **Desktop Framework** | [Wails v2](https://wails.io/) v2.12.0 | Native desktop app wrapper (Go + WebView) |
| **Backend Language** | Go 1.23 | Download engine, HTTP server, database, yt-dlp integration |
| **Frontend Language** | Vanilla JavaScript (ES Modules) | UI rendering, event handling, graph drawing |
| **Styling** | CSS3 (Custom Properties, Grid, Flexbox) | IDM-style professional interface |
| **Bundler** | Vite 3.x | Frontend development server and production builds |
| **Database** | SQLite 3 (via `go-sqlite3`) | Download history persistence |
| **Video Downloader** | [yt-dlp](https://github.com/yt-dlp/yt-dlp) | YouTube and video site downloading |
| **Build Tool** | Wails CLI | Compiles Go backend + frontend into native binary |
| **Extension Bridge** | Go `net/http` local server | HTTP API on `localhost:9981` for browser extension |

### Go Dependencies (`go.mod`)

| Package | Version | Purpose |
|---------|---------|---------|
| `github.com/wailsapp/wails/v2` | v2.12.0 | Desktop application framework |
| `github.com/mattn/go-sqlite3` | v1.14.33 | SQLite driver for download history |
| `github.com/gorilla/websocket` | v1.5.3 | WebSocket support (Wails runtime) |
| `github.com/labstack/echo/v4` | v4.13.3 | HTTP framework (Wails internal) |
| `github.com/go-ole/go-ole` | v1.3.0 | Windows COM interop |
| `golang.org/x/sys` | v0.30.0 | OS-level system calls |
| `github.com/wailsapp/go-webview2` | v1.0.22 | Windows WebView2 runtime |

---

## Features

### Core Downloading

| Feature | Description |
|---------|-------------|
| **Multi-Segment Downloads** | Downloads files in 8 parallel chunks (IDM-style) for maximum bandwidth utilization |
| **Direct URL Downloads** | Paste any HTTP/HTTPS URL to download files, archives, software, etc. |
| **YouTube / Video Downloads** | Download videos from 14+ platforms via yt-dlp with quality selection |
| **Pause / Resume** | Pause any download and resume it later from where it left off |
| **Stop Downloads** | Stop a download completely without removing it from the list |
| **Delete Downloads** | Remove downloads and their files with confirmation dialog |
| **Auto-Paste Detection** | Paste a URL anywhere on the page and it auto-starts downloading |
| **URL Bar** | Dedicated address bar for entering/pasting download URLs |
| **Duplicate Detection** | Prevents starting the same download twice |

### Video Quality Selection

When you paste a video URL (YouTube, Vimeo, TikTok, etc.), a quality selection modal appears with these options:

| Quality | Format | Badge |
|---------|--------|-------|
| 1080p Full HD | .mp4 | HD |
| 720p HD | .mp4 | HD |
| 480p SD | .mp4 | — |
| 360p Low | .mp4 | — |
| Audio Only | .m4a | AUDIO |
| Auto Best | .mp4 | AUTO |

### Supported Video Platforms

YouTube, Vimeo, Dailymotion, Facebook, Instagram, Twitter/X, TikTok, Twitch, Reddit, Bilibili, SoundCloud

### Analysis Dashboard

A dedicated full-page analysis view accessible from the toolbar or menu, showing:

| Metric | Description |
|--------|-------------|
| **Current Speed** | Real-time download speed in KB/s or MB/s |
| **Top Speed** | Peak speed achieved during the current download |
| **Downloaded** | Total bytes downloaded so far |
| **Elapsed Time** | Time since download started (H:M:S format) |
| **Progress** | Download percentage (or stream percentage for videos) |
| **ETA** | Estimated time remaining based on current speed |
| **Speed Graph** | Canvas-rendered real-time line graph with gradient fill, grid, axis labels, and peak speed marker |

### UI Features

| Feature | Description |
|---------|-------------|
| **Menu Bar** | Traditional desktop menu bar with 5 dropdown menus |
| **Toolbar** | Icon toolbar with quick-access buttons |
| **Sidebar** | Category tree with live counts for filtering |
| **Download List** | Columnar table with file icon, name, size, speed, progress bar, status, ETA |
| **Status Bar** | Bottom bar showing server connection, download count, global speed, queue |
| **Toast Notifications** | Non-intrusive notifications for success, error, and info messages |
| **File Type Icons** | Automatic icon assignment based on file extension |
| **Context Menus** | Custom dropdown menus with hover switching |
| **Modals** | Add URL, Quality Selection, Confirm Delete, About dialogs |

### Download History

All downloads are persisted in a SQLite database. When you reopen the app, your previous downloads appear in the list with their last known status.

---

## Screenshots

The application features an IDM-style interface with:

```
┌─────────────────────────────────────────────────────────┐
│ Tasks  File  Downloads  View  Help                      │ ← Menu Bar
├─────────────────────────────────────────────────────────┤
│ ➕ Add URL │ ▶️ Resume │ ⏸ Pause │ ⏹ Stop │ 🗑 Remove │ 📊 Analysis │ ← Toolbar
├─────────────────────────────────────────────────────────┤
│ Address: [https://example.com/file.zip          ] [Add] │ ← URL Input Bar
├──────────┬──────────────────────────────────────────────┤
│ Categories│  # │ File Name        │ Size │ Speed │ ...  │
│ ☐ All     │  📎│ example.zip      │ 5 MB │ 2 MB/s│ ...  │
│ ☐ Down.   │  🎬│ video.mp4        │ 1 GB │ 5 MB/s│ ...  │
│ ☐ Done    │                                              │
│ ☐ Paused  │                                              │
│ File Types│                                              │
│ ☐ Videos  │                                              │
│ ☐ Music   │                                              │
│ ☐ Docs    │                                              │
│ ☐ Apps    │                                              │
├──────────┴──────────────────────────────────────────────┤
│ 🟢 STN Pro Connected │ 2 downloads │ 7 MB/s │ Queue: 2 │ ← Status Bar
└─────────────────────────────────────────────────────────┘
```

---

## Prerequisites

### Required

| Software | Version | Install Command |
|----------|---------|-----------------|
| **Go** | 1.23+ | `sudo snap install go --classic` or [go.dev](https://go.dev/dl/) |
| **Node.js** | 16+ | `sudo apt install nodejs npm` or [nodejs.org](https://nodejs.org) |
| **Wails CLI** | v2.12+ | `go install github.com/wailsapp/wails/v2/cmd/wails@latest` |
| **yt-dlp** | Latest | `pip install yt-dlp` (for video downloads) |

### Verify Installation

```bash
# Check Go
go version
# Expected: go version go1.23+ ...

# Check Node.js
node --version
# Expected: v16+ ...

# Check Wails
wails version
# Expected: wails v2.x.x

# Check yt-dlp
yt-dlp --version
# Expected: 2024.x.x or later
```

---

## Installation

### 1. Clone the Repository

```bash
git clone https://github.com/yourusername/stndownloader.git
cd stndownloader
```

### 2. Install Go Dependencies

```bash
go mod download
```

### 3. Install Frontend Dependencies

```bash
cd frontend
npm install
cd ..
```

### 4. Verify Dependencies

```bash
# Check all dependencies are installed
go mod verify
cd frontend && npm ls && cd ..
```

---

## Running the Application

### Development Mode (Recommended for Development)

```bash
wails dev
```

This starts:
- The Go backend with hot-reload
- A Vite dev server for the frontend with hot-reload
- Opens the app in a native window
- Exposes the dev tools at `http://localhost:34115`

### Production Build

```bash
# Build for production
wails build

# The binary will be at:
# Linux:   build/bin/stndownloader
# macOS:   build/bin/stndownloader.app
# Windows: build/bin/stndownloader.exe

# Run the built binary
./build/bin/stndownloader
```

### Quick Run (if already built)

```bash
./build/bin/stndownloader
```

---

## Building for Production

### Build Commands

```bash
# Standard build (optimized)
wails build

# Build with debug symbols
wails build -debug

# Build for specific platform
wails build -platform linux/amd64
wails build -platform darwin/amd64
wails build -platform windows/amd64

# Clean build
rm -rf build/bin
wails build
```

### Build Output

| Platform | Output Location | Type |
|----------|----------------|------|
| Linux | `build/bin/stndownloader` | ELF Binary |
| macOS | `build/bin/stndownloader.app` | Application Bundle |
| Windows | `build/bin/stndownloader.exe` | PE Executable |

### Build Configuration

The build is configured in `wails.json`:

```json
{
  "$schema": "https://wails.io/schemas/config.v2.json",
  "name": "STN Downloader Pro",
  "outputfilename": "stndownloader",
  "frontend:install": "npm install",
  "frontend:build": "npm run build",
  "frontend:dev:watcher": "npm run dev",
  "frontend:dev:serverUrl": "auto"
}
```

---

## Architecture

### High-Level Architecture

```
┌─────────────────────────────────────────────────────┐
│                  Desktop Window                      │
│                  (Wails Runtime)                      │
├──────────────────┬──────────────────────────────────┤
│   Go Backend     │     WebView (Frontend)             │
│   (main.go)      │     (index.html + main.js)         │
│                  │                                    │
│  ┌─────────────┐ │  ┌────────────────────────────┐  │
│  │ App struct   │ │  │ DOM UI                      │  │
│  │  - ctx       │◄├─►│  - Menu Bar                  │  │
│  │  - db        │ │  │  - Toolbar                   │  │
│  │  - downloads │ │  │  - URL Bar                   │  │
│  └──────┬──────┘ │  │  - Download List              │  │
│         │        │  │  - Analysis Page              │  │
│  ┌──────┴──────┐ │  │  - Modals                    │  │
│  │ HTTP Server  │ │  └────────────────────────────┘  │
│  │ :9981        │ │                                    │
│  │  /add        │ │  ┌────────────────────────────┐  │
│  │  /status     │ │  │ Wails Runtime Events         │  │
│  └──────┬──────┘ │  │  - file_info                  │  │
│         │        │  │  - download_progress          │  │
│  ┌──────┴──────┐ │  │  - download_paused            │  │
│  │ SQLite DB    │ │  │  - link_from_extension       │  │
│  │ ~/.stn_*.db  │ │  └────────────────────────────┘  │
│  └─────────────┘ │                                    │
├──────────────────┴──────────────────────────────────┤
│              Browser Extension                        │
│              (Chrome/Firefox)                          │
│              Sends URLs to localhost:9981/add          │
└─────────────────────────────────────────────────────┘
```

### Communication Flow

```
Browser Extension ──HTTP──► Local Server (:9981) ──Event──► Frontend
                                                                       │
Frontend ──Wails Bind──► Go Backend (DownloadFile) ──HTTP──► Remote Server
                                                                       │
Go Backend ──Event──► Frontend (progress, file_info)
```

---

## Project Structure

```
stndownloader/
├── main.go                          # Application entry point, Wails configuration
├── app.go                           # Core backend: download engine, DB, HTTP server
├── go.mod                           # Go module definition and dependencies
├── go.sum                           # Go dependency checksums
├── wails.json                       # Wails build and dev configuration
├── .gitignore                       # Git ignore rules
│
├── build/                           # Build configuration and resources
│   ├── appicon.png                  # Application icon
│   ├── README.md                    # Wails build README
│   ├── bin/                         # Compiled binaries (gitignored)
│   │   └── stndownloader
│   ├── darwin/                      # macOS plist files
│   │   ├── Info.plist
│   │   └── Info.dev.plist
│   └── windows/                     # Windows build resources
│       ├── info.json
│       ├── icon.ico
│       ├── wails.exe.manifest
│       └── installer/
│           ├── project.nsi
│           └── wails_tools.nsh
│
└── frontend/                        # Frontend application
    ├── index.html                   # HTML entry point
    ├── package.json                 # NPM dependencies and scripts
    ├── package-lock.json            # NPM lock file
    ├── package.json.md5             # Build cache hash
    │
    ├── src/                         # Source files
    │   ├── main.js                  # Main JavaScript: UI, events, download logic
    │   ├── style.css                # Primary CSS: layout, components, animations
    │   ├── app.css                  # Secondary CSS: logo, inputs, buttons
    │   └── assets/
    │       ├── images/
    │       │   └── logo-universal.png
    │       └── fonts/
    │           ├── nunito-v16-latin-regular.woff2
    │           └── OFL.txt
    │
    ├── dist/                        # Built frontend (served by Wails)
    │   ├── index.html
    │   └── assets/
    │       ├── index.[hash].js
    │       ├── index.[hash].css
    │       └── logo-universal.[hash].png
    │
    ├── node_modules/                # NPM dependencies
    └── wailsjs/                     # Auto-generated Wails bindings
        ├── go/
        │   └── main/
        │       ├── App.js           # Go method bindings (JS wrappers)
        │       └── App.d.ts         # TypeScript declarations
        └── runtime/
            └── runtime.js           # Wails runtime (events, etc.)
```

---

## How It Works

### Download Engine

The download engine is implemented in `app.go` and supports two modes:

#### 1. Multi-Segment Chunked Download (Known File Size)

When the server returns a `Content-Length` header:

```
File: example.zip (100 MB)
┌──────────┬──────────┬──────────┬──────────┬──────────┬──────────┬──────────┬──────────┐
│ Chunk 1  │ Chunk 2  │ Chunk 3  │ Chunk 4  │ Chunk 5  │ Chunk 6  │ Chunk 7  │ Chunk 8  │
│ 0-12.5MB │12.5-25MB │25-37.5MB │37.5-50MB │50-62.5MB │62.5-75MB │75-87.5MB │87.5-100MB│
│ goroutine│ goroutine│ goroutine│ goroutine│ goroutine│ goroutine│ goroutine│ goroutine│
└──────────┴──────────┴──────────┴──────────┴──────────┴──────────┴──────────┴──────────┘
                    All 8 chunks download simultaneously using HTTP Range requests
```

**How it works:**
1. Sends an initial `HEAD` request to get file size
2. Creates a file pre-allocated to the full size
3. Splits the file into 8 equal chunks
4. Launches 8 goroutines, each downloading its chunk with `Range: bytes=X-Y` header
5. Each goroutine writes directly to its offset using `WriteAt()`
6. A progress reporter goroutine emits events every second
7. Uses `sync.WaitGroup` to wait for all chunks to complete

#### 2. Simple Download (Unknown File Size)

When `Content-Length` is not available:

```
Server ────GET────► Go Backend ──stream──► Disk
         (no Range)         reads 64KB chunks
                            reports progress every 1s
```

### YouTube / Video Downloads

For video sites, the app delegates to **yt-dlp**:

```
User pastes YouTube URL
        │
        ▼
Frontend detects video URL pattern
        │
        ▼
Calls GetVideoFormats(url) ──► yt-dlp -j url (fetch metadata)
        │
        ▼
Quality modal appears with format options
        │
        ▼
User selects quality and clicks "Download Now"
        │
        ▼
Calls DownloadFile(url, format) ──► yt-dlp -f <format> --newline --progress -o <path> url
        │
        ▼
Parses yt-dlp stdout for progress percentage and speed
        │
        ▼
Emits download_progress events to frontend
        │
        ▼
Frontend displays progress bar, speed, ETA
```

**Supported video sites:** youtube.com, youtu.be, vimeo.com, dailymotion.com, facebook.com, fb.watch, instagram.com, twitter.com, x.com, tiktok.com, twitch.tv, reddit.com, bilibili.com, soundcloud.com

### Browser Extension Bridge

The Go backend runs an HTTP server on port `9981` that bridges browser extensions to the desktop app:

#### Endpoints

| Endpoint | Method | Parameters | Response | Purpose |
|----------|--------|------------|----------|---------|
| `/add` | GET/POST | `url` (query param) | `OK` | Send a URL from the browser extension to start downloading |
| `/status` | GET | — | `{"status":"running","version":"2.0"}` | Health check to verify the app is running |

#### Flow

```
Browser Tab
    │
    ▼ User clicks "Download with STN" button or extension intercepts a download
    │
    ▼
Browser Extension (content script / popup)
    │
    ▼ fetch("http://localhost:9981/add?url=" + encodeURIComponent(videoUrl))
    │
    ▼
STN Downloader Pro HTTP Server (:9981)
    │
    ▼ Emits Wails event: "link_from_extension" with the URL
    │
    ▼
Frontend receives event
    │
    ▼ Shows toast: "New link received from browser extension"
    │
    ▼ Calls processUrl(url) — same as pasting a URL in the app
```

#### Server Lifecycle

- Starts automatically when the app launches (in `startup()`)
- Runs in a goroutine so it doesn't block the main thread
- Uses `http.NewServeMux()` for routing
- Listens on `0.0.0.0:9981` (all interfaces)
- The frontend polls `/status` every 15 seconds to show connection status in the status bar

### Analysis Page

The analysis page is a full-page view accessible from the toolbar "Analysis" button or the Tasks menu.

#### State Tracking

```javascript
analysisHistory = []        // Array of {time: timestamp, speed: bytesPerSec}
analysisTopSpeed = 0        // Peak speed achieved
analysisStartTime = 0       // When download started (Date.now())
analysisTotalBytes = 0      // Total bytes downloaded
analysisCurrentSpeed = 0    // Current speed in bytes/sec
analysisActiveUrl = ''      // URL of the download being analyzed
```

#### Graph Rendering

The speed graph is drawn on an HTML5 Canvas with:

- **Dark theme** background (`#1a1a2e`)
- **Grid lines** for readability (every 40px vertical, 60px horizontal)
- **Y-axis labels** showing formatted speed values (e.g., "2.50 MB/s")
- **X-axis labels** showing elapsed time (e.g., "0s", "30s", "1m 0s")
- **Gradient fill** under the speed line (blue gradient fading to transparent)
- **Speed line** in blue (`#0078d4`)
- **Current point** with glow effect
- **Peak speed marker** — dashed gold line with label
- **HiDPI/Retina support** via `devicePixelRatio` scaling

#### Auto-Refresh

- The analysis page auto-refreshes every 1 second when visible
- Updates current speed, top speed, downloaded bytes, elapsed time, progress, ETA
- Redraws the speed graph with new data points
- Maintains a rolling window of 120 data points

### URL Processing Flow

```
User Action (paste/enter URL)
        │
        ▼
processUrl(url)
        │
        ├─► Validates URL (must start with http:// or https://)
        │
        ├─► Checks for duplicate (already downloading?)
        │
        ├─► Detects if URL is a video site
        │       │
        │       ├─ YES: GetVideoFormats() → Quality Modal → triggerDownload()
        │       │
        │       └─ NO: triggerDownload(url, 'best')
        │
        ▼
triggerDownload(url, format)
        │
        ├─► Creates download row in UI (status: "Starting...")
        │
        ├─► Resets analysis state for new download
        │
        ├─► Calls Go backend: DownloadFile(url, format)
        │       │
        │       ├─► Video site: handleYouTube() → yt-dlp
        │       │
        │       └─► Direct URL: handleDirectDownload()
        │               │
        │               ├─► HEAD request → get size & filename
        │               │
        │               ├─► Fallback: GET request if HEAD fails
        │               │
        │               ├─► Unknown size: simpleDownload()
        │               │
        │               └─► Known size: chunkedDownload()
        │
        ▼
Events flow back to frontend:
        │
        ├─► file_info → Updates filename, size, icon
        ├─► download_progress → Updates progress bar, speed, ETA
        └─► download_paused → Updates status to Paused
```

---

## Menu Bar & Toolbar

### Menu Bar

| Menu | Items | Functionality |
|------|-------|---------------|
| **Tasks** | New Download | Opens the Add URL modal |
| | Add URL from Clipboard | Opens the Add URL modal |
| | Pause All | Pauses all active downloads |
| | Resume All | Resumes all paused downloads |
| | Speed Analysis | Opens the analysis page |
| **File** | Add URL | Opens the Add URL modal |
| | Export List | Export download list (planned) |
| | Open Download Folder | Shows download folder path |
| **Downloads** | Resume | Resumes selected download |
| | Pause | Pauses selected download |
| | Stop | Stops selected download |
| | Remove | Deletes selected download with confirmation |
| | Clear Completed | Removes all completed downloads from the list |
| **View** | All Downloads | Shows all downloads |
| | Downloading | Filters to active downloads |
| | Completed | Filters to completed downloads |
| | Paused | Filters to paused/stopped downloads |
| | Videos | Filters to video files (.mp4, .webm, .mkv, etc.) |
| | Music | Filters to audio files (.mp3, .wav, .flac, etc.) |
| | Documents | Filters to document files (.pdf, .doc, .xlsx, etc.) |
| | Programs | Filters to executable files (.exe, .msi, .dmg, etc.) |
| **Help** | About STN Downloader | Shows app version and info |
| | Keyboard Shortcuts | Shows keyboard shortcut reference |

### Toolbar Buttons

| Button | Icon | Shortcut | Action |
|--------|------|----------|--------|
| Add URL | ➕ (green +) | `Ctrl+U` | Opens Add URL modal |
| Resume | ▶️ (blue play) | `F5` | Resumes selected download |
| Pause | ⏸ (orange pause) | `F6` | Pauses selected download |
| Stop | ⏹ (red stop) | — | Stops selected download |
| Remove | 🗑 (gray trash) | `Delete` | Deletes selected download |
| Analysis | 📊 (blue chart) | — | Opens analysis page |

### Sidebar Categories

| Category | Icon | Filter Logic |
|----------|------|-------------|
| All Downloads | 📋 | Shows all items |
| Downloading | ⬇️ | Status contains "%" or is "Connecting..." or "Starting..." |
| Completed | ✅ | Status equals "Completed" |
| Paused | ⏸️ | Status equals "Paused" or "Stopped" |
| Videos | 🎬 | Extension in: mp4, webm, mkv, avi, mov, flv, wmv |
| Music | 🎵 | Extension in: mp3, wav, flac, aac, ogg, wma, m4a |
| Documents | 📄 | Extension in: pdf, doc, docx, xls, xlsx, ppt, pptx |
| Programs | 💻 | Extension in: exe, msi, dmg, deb, rpm, apk |

---

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+U` | Open Add URL modal |
| `F5` | Resume selected download |
| `F6` | Pause selected download |
| `Delete` | Remove selected download (with confirmation) |
| `Escape` | Close any open modal |

---

## Browser Extension

### How the Extension Works

The STN Downloader Pro browser extension lets you send download URLs from your browser directly to the desktop application. Here's how it works:

```
┌─────────────────────────────────────────┐
│            Browser Extension             │
│                                         │
│  1. User visits a page with a video     │
│     or clicks the extension icon        │
│                                         │
│  2. Content script detects download     │
│     links or user copies a URL          │
│                                         │
│  3. Popup script sends URL to:          │
│     http://localhost:9981/add?url=...   │
│                                         │
│  4. STN Downloader Pro receives the URL │
│     and starts the download             │
└─────────────────────────────────────────┘
```

### Extension Files

The extension would consist of these files:

```
extension/
├── manifest.json          # Extension configuration (Manifest V3)
├── popup.html             # Extension popup UI
├── popup.js               # Popup logic
├── content.js             # Content script (runs on web pages)
├── background.js          # Service worker (handles background tasks)
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

### manifest.json Reference

The `manifest.json` file is the configuration file for a Chrome/Firefox browser extension. Here is a complete reference for what a STN Downloader extension manifest would look like:

```json
{
  "manifest_version": 3,
  "name": "STN Downloader - Send to Desktop",
  "version": "1.0.0",
  "description": "Send download URLs from your browser to STN Downloader Pro desktop application",

  "permissions": [
    "activeTab",
    "contextMenus",
    "clipboardRead"
  ],

  "host_permissions": [
    "http://localhost:9981/*"
  ],

  "action": {
    "default_popup": "popup.html",
    "default_icon": {
      "16": "icons/icon16.png",
      "48": "icons/icon48.png",
      "128": "icons/icon128.png"
    },
    "default_title": "Send to STN Downloader"
  },

  "background": {
    "service_worker": "background.js"
  },

  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": ["content.js"]
    }
  ],

  "icons": {
    "16": "icons/icon16.png",
    "48": "icons/icon48.png",
    "128": "icons/icon128.png"
  }
}
```

#### manifest.json Fields Explained

| Field | Purpose |
|-------|---------|
| `manifest_version` | Version 3 is the current standard for Chrome extensions |
| `name` | Display name shown in browser extension page |
| `version` | Extension version number |
| `description` | Short description shown in extension listings |
| `permissions` | What the extension can access — `activeTab` for current tab, `contextMenus` for right-click menu, `clipboardRead` for clipboard |
| `host_permissions` | URLs the extension can make requests to — here, only the local STN server on port 9981 |
| `action.default_popup` | The HTML file shown when clicking the extension icon |
| `action.default_icon` | Icons at different sizes for the toolbar |
| `background.service_worker` | Background script that runs independently of web pages |
| `content_scripts` | Scripts injected into web pages — `matches: "<all_urls>"` means it runs on all sites |
| `icons` | Icons shown in the Chrome/Firefox extension management page |

### Building the Extension

1. Create the `extension/` directory with the files above
2. Open Chrome and go to `chrome://extensions/`
3. Enable "Developer mode" (toggle in top-right)
4. Click "Load unpacked"
5. Select the `extension/` directory
6. The extension icon appears in the toolbar

### Extension Communication

The extension communicates with STN Downloader via HTTP:

```
Extension → STN Downloader:
  GET http://localhost:9981/add?url=https://youtube.com/watch?v=...

STN Downloader → Extension:
  Response: "OK"

Extension → STN Downloader (health check):
  GET http://localhost:9981/status

STN Downloader → Extension:
  Response: {"status":"running","version":"2.0"}
```

### Auto-Paste from Clipboard

The desktop app also supports automatic URL detection from the clipboard:

- **In the URL bar**: Paste any URL and it auto-starts the download (no Enter needed)
- **On the page**: Paste a URL anywhere on the page (not in an input field) and it auto-starts
- Both methods validate that the URL starts with `http://` or `https://`

---

## Database

### Storage

- **Location**: `~/.stn_downloader.db` (SQLite file in user home directory)
- **Engine**: SQLite 3 via `github.com/mattn/go-sqlite3` (CGo driver)

### Schema

```sql
CREATE TABLE IF NOT EXISTS downloads (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT,
    url        TEXT UNIQUE,
    size       TEXT,
    status     TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### Fields

| Column | Type | Description |
|--------|------|-------------|
| `id` | INTEGER | Auto-incrementing primary key |
| `name` | TEXT | File name (extracted from URL or Content-Disposition) |
| `url` | TEXT UNIQUE | Download URL (unique constraint prevents duplicates) |
| `size` | TEXT | Human-readable file size (e.g., "5.2 MB", "YouTube Stream") |
| `status` | TEXT | Current status: "Downloading", "Completed", "Paused", "Error" |
| `created_at` | DATETIME | Timestamp when the download was first added |

### Status Values

| Status | Meaning |
|--------|---------|
| `Downloading` | Actively downloading |
| `Completed` | Download finished successfully |
| `Paused` | Download was paused by user |
| `Stopped` | Download was stopped by user |
| `Error` | Download failed (error details in console) |

---

## API Reference

### Go Backend Methods (Exported to Frontend)

These methods are exposed to the frontend via Wails bindings:

#### `DownloadFile(url string, format string) string`

Starts downloading a file.

- **Parameters**:
  - `url`: The download URL
  - `format`: Video format ID (e.g., `"best"`, `"bestvideo[height<=1080]+bestaudio/best"`)
- **Returns**: `"Done"`, `"Paused"`, or `"Error: ..."`
- **Side effects**: Emits `file_info` and `download_progress` events

#### `GetDownloads() []map[string]string`

Returns all download records from the database.

- **Returns**: Array of `{name, url, size, status}` objects

#### `PauseDownload(url string)`

Pauses an active download by cancelling its context.

- **Parameters**: `url` — the download URL
- **Side effects**: Emits `download_paused` event, updates DB status to "Paused"

#### `DeleteDownload(url string, fileName string) string`

Deletes a download record and its file from disk.

- **Parameters**:
  - `url`: The download URL
  - `fileName`: The file name to delete from Downloads folder
- **Returns**: `"Deleted"` or `"DB Error: ..."`
- **Side effects**: Removes file and `.part` file from disk

#### `GetVideoFormats(url string) []map[string]string`

Fetches available video formats for a URL via yt-dlp.

- **Parameters**: `url` — the video URL
- **Returns**: Array of `{id, quality, ext}` objects

### Wails Events (Backend → Frontend)

| Event | Data | When |
|-------|------|------|
| `file_info` | `{url, size, name}` | When file metadata is known (after HEAD request or yt-dlp title fetch) |
| `download_progress` | `{url, sent, speed?}` | Every second during download. `sent` = cumulative bytes (or percentage for YouTube). `speed` = string like "1.5MiB/s" (YouTube only) |
| `download_paused` | `url` (string) | When a download is paused |
| `link_from_extension` | `url` (string) | When a URL is received from the browser extension via HTTP |

### Frontend Functions (Global)

| Function | Purpose |
|----------|---------|
| `startDownload()` | Opens the Add URL modal |
| `submitUrlBar()` | Processes URL from the address bar |
| `submitNewUrl()` | Processes URL from the modal input |
| `triggerDownload(url, format)` | Initiates a download |
| `pauseDownload()` | Pauses the selected download |
| `resumeDownload()` | Resumes the selected download by re-downloading |
| `stopDownload()` | Stops the selected download |
| `deleteDownload()` | Shows delete confirmation, then deletes |
| `showAnalysis()` | Switches to the analysis page |
| `hideAnalysis()` | Switches back to the main download list |
| `filterCategory(category, element)` | Filters download list by status or file type |
| `showAlert(title, message)` | Shows a custom modal dialog |
| `clearCompleted()` | Removes all completed downloads from the UI |
| `exportList()` | Export feature (planned) |
| `openDownloadFolder()` | Shows download folder path (planned: open in file manager) |
| `showAbout()` | Shows the About dialog |

---

## Configuration

### Window Settings (`main.go`)

```go
wails.Run(&options.App{
    Title:     "STN Downloader Pro",
    Width:     1200,       // Initial window width
    Height:    750,        // Initial window height
    MinWidth:  900,        // Minimum window width
    MinHeight: 600,        // Minimum window height
    BackgroundColour: &options.RGBA{R: 245, G: 247, B: 250, A: 1},
})
```

### CSS Variables (`style.css`)

The entire theme is customizable via CSS custom properties:

```css
:root {
    --stn-primary: #0078d4;          /* Primary blue accent */
    --stn-success: #28a745;          /* Green for completed/success */
    --stn-danger: #dc3545;           /* Red for errors/delete */
    --stn-warning: #ffc107;          /* Yellow for warnings */
    --stn-orange: #fd7e14;           /* Orange for paused */
    --stn-bg: #ffffff;               /* Main background */
    --stn-bg-secondary: #f8f9fa;     /* Secondary background */
    --stn-text: #212529;             /* Primary text color */
    --stn-text-secondary: #6c757d;   /* Secondary text color */
    --stn-border: #dee2e6;           /* Border color */
    --stn-font: 'Segoe UI', ...;     /* Font stack */
    --stn-font-mono: 'Cascadia Code', ...; /* Monospace font */
    --stn-radius: 8px;               /* Border radius */
    --stn-transition: 0.15s ease;    /* Animation speed */
}
```

### Download Directory

Files are downloaded to `~/Downloads` by default. This is set in `app.go`:

```go
func NewApp() *App {
    home, _ := os.UserHomeDir()
    return &App{
        downloadDir: filepath.Join(home, "Downloads"),
    }
}
```

### Local Server Port

The extension bridge server listens on port `9981`. Change it in `app.go`:

```go
server := &http.Server{
    Addr:    ":9981",
    Handler: mux,
}
```

### Chunk Count

By default, downloads are split into 8 chunks. Change in `chunkedDownload()`:

```go
numChunks := 8
```

---

## Troubleshooting

### Common Issues

#### "yt-dlp is not installed" error

```bash
# Install yt-dlp
pip install yt-dlp

# Or with pipx (recommended)
pipx install yt-dlp

# Verify installation
yt-dlp --version
```

#### Video download fails / no formats shown

```bash
# Update yt-dlp to latest version
pip install --upgrade yt-dlp

# Or
yt-dlp -U

# Test with a video URL
yt-dlp -j "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
```

#### Direct download returns "Error: Server returned HTTP 403"

- The server may be blocking requests without proper headers
- Some servers require a User-Agent header
- Try downloading the URL directly in a browser first to verify it works

#### Extension can't connect to STN Downloader

1. Make sure STN Downloader Pro is running
2. Check the status bar — it should show "STN Pro Connected" with a green dot
3. Open `http://localhost:9981/status` in your browser — it should return JSON
4. If using a different port, update the extension's fetch URL

#### Build fails

```bash
# Clean and rebuild
rm -rf build/bin frontend/dist frontend/node_modules
cd frontend && npm install && npm run build && cd ..
wails build

# If go-sqlite3 fails, install CGo dependencies
sudo apt install gcc  # Linux
# On macOS, make sure Xcode Command Line Tools are installed
```

#### Application window is blank

```bash
# Rebuild the frontend
cd frontend
npm run build
cd ..
# Rebuild the app
wails build
```

### Debug Mode

```bash
# Run with debug logging
wails dev -loglevel debug

# Check Wails doctor
wails doctor
```

---

## Development

### Project Commands

```bash
# Start development server with hot-reload
wails dev

# Build for production
wails build

# Check system requirements
wails doctor

# Build frontend only
cd frontend && npm run build

# Run frontend dev server only
cd frontend && npm run dev
```

### File Locations

| File | Purpose | When to Edit |
|------|---------|-------------|
| `main.go` | App entry point, window config | Change window size, title, theme |
| `app.go` | All backend logic | Add features, change download behavior, modify API |
| `frontend/src/main.js` | All frontend logic | Add UI features, change behavior |
| `frontend/src/style.css` | All styling | Change colors, layout, animations |
| `frontend/src/app.css` | Logo and input styles | Change logo, input appearance |
| `wails.json` | Build configuration | Change build commands, app name |

### Adding New Backend Methods

1. Add the method to `app.go` on the `App` struct
2. Export it with a capital letter
3. Rebuild: `wails dev` or `wails build`
4. Wails auto-generates the JS bindings in `frontend/wailsjs/go/main/App.js`

### Adding New Frontend Events

1. In Go: `runtime.EventsEmit(a.ctx, "event_name", data)`
2. In JS: `EventsOn('event_name', (data) => { ... })`

---

## License

This project is for educational and personal use.

---

## Author

**STN Pro**
- Email: taimoorzaman1993@gmail.com

---

## Acknowledgments

- [Wails](https://wails.io/) — The Go desktop framework
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) — Video downloading
- [SQLite](https://www.sqlite.org/) — Database engine
- [Vite](https://vitejs.dev/) — Frontend build tool
