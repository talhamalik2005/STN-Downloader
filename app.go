package main

import (
	"bufio"
	"context"
	"database/sql"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	goruntime "runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

const defaultUserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

var logMu sync.Mutex

// logToFile appends a line to ~/stn_errors.log so download failures can be
// diagnosed even on the installed Windows binary.
func logToFile(line string) {
	home, err := os.UserHomeDir()
	if err != nil {
		return
	}
	logPath := filepath.Join(home, "stn_errors.log")
	logMu.Lock()
	defer logMu.Unlock()
	f, err := os.OpenFile(logPath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0644)
	if err != nil {
		return
	}
	defer f.Close()
	fmt.Fprintf(f, "[%s] %s\n", time.Now().Format("2006-01-02 15:04:05"), line)
}

type App struct {
	ctx         context.Context
	db          *sql.DB
	cancelFuncs map[string]context.CancelFunc
	mu          sync.Mutex
	downloadDir string
	sourceCache map[string][]mediaSource
}

func NewApp() *App {
	home, _ := os.UserHomeDir()
	return &App{
		cancelFuncs: make(map[string]context.CancelFunc),
		downloadDir: filepath.Join(home, "Downloads"),
		sourceCache: make(map[string][]mediaSource),
	}
}

// setCmdEnv sets the PATH to include deno and yt-dlp locations
func setCmdEnv(cmd *exec.Cmd) {
	home, _ := os.UserHomeDir()
	denoPath := filepath.Join(home, ".deno", "bin")
	localBin := filepath.Join(home, ".local", "bin")

	// Build new PATH with deno and local bin prepended
	// Note: use os.PathListSeparator — ';' on Windows, ':' on Unix
	currentPath := os.Getenv("PATH")
	newPath := denoPath + string(os.PathListSeparator) + localBin + string(os.PathListSeparator) + currentPath

	// If cmd.Env is nil, copy from os.Environ
	env := os.Environ()
	found := false
	for i, e := range env {
		if strings.HasPrefix(e, "PATH=") {
			env[i] = "PATH=" + newPath
			found = true
			break
		}
	}
	if !found {
		env = append(env, "PATH="+newPath)
	}
	cmd.Env = env
}

// ─── Local Server (Extension Bridge) ──────────────────────────────────────

func (a *App) startLocalServer() {
	mux := http.NewServeMux()

	// CORS middleware — allows browser extension to communicate
	corsHandler := func(next http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Access-Control-Allow-Origin", "*")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
			if r.Method == "OPTIONS" {
				w.WriteHeader(http.StatusOK)
				return
			}
			next(w, r)
		}
	}

	mux.HandleFunc("/add", corsHandler(func(w http.ResponseWriter, r *http.Request) {
		url := r.URL.Query().Get("url")
		filename := r.URL.Query().Get("filename")
		if url == "" {
			// Try to read from POST body
			if r.Method == "POST" {
				body, err := io.ReadAll(r.Body)
				if err == nil {
					url = strings.TrimSpace(string(body))
				}
			}
		}
		if url != "" {
			// If filename is provided, include it in the event data
			data := map[string]any{"url": url}
			if filename != "" {
				data["filename"] = filename
			}
			runtime.EventsEmit(a.ctx, "link_from_extension", data)
			w.Header().Set("Content-Type", "text/plain")
			fmt.Fprintf(w, "OK")
		} else {
			http.Error(w, "Missing url parameter", http.StatusBadRequest)
		}
	}))

	mux.HandleFunc("/status", corsHandler(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"status":"running","version":"2.0"}`)
	}))

	server := &http.Server{
		Addr:    ":9981",
		Handler: mux,
	}

	go func() {
		if err := server.ListenAndServe(); err != nil {
			fmt.Println("STN Server error:", err)
		}
	}()
}

// ─── Startup ──────────────────────────────────────────────────────────────

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	a.initDB()
	go a.startLocalServer()
	os.MkdirAll(a.downloadDir, 0755)

	// Auto-provide yt-dlp so video downloads work out of the box
	a.ensureYtDlp()

	// Export YouTube cookies from Chrome if not already exported
	go a.exportCookiesIfNeeded()
}

// ensureYtDlp makes yt-dlp available even if it isn't installed. If it is not
// found on PATH, it downloads the standalone binary into <home>/stn-ytdlp and
// prepends that folder to PATH — so the installed app works without the user
// having to install anything (important on Windows).
func (a *App) ensureYtDlp() {
	home, _ := os.UserHomeDir()
	binDir := filepath.Join(home, "stn-ytdlp")
	exe := "yt-dlp"
	if goruntime.GOOS == "windows" {
		exe = "yt-dlp.exe"
	}
	localPath := filepath.Join(binDir, exe)

	// Already on PATH — nothing to do.
	if _, err := exec.LookPath("yt-dlp"); err == nil {
		fmt.Println("yt-dlp already available")
		return
	}

	// Already bundled from a previous run — just add to PATH.
	if _, err := os.Stat(localPath); err == nil {
		os.Setenv("PATH", binDir+string(os.PathListSeparator)+os.Getenv("PATH"))
		fmt.Println("Using bundled yt-dlp:", localPath)
		return
	}

	fmt.Println("yt-dlp not found, downloading bundled copy...")
	logToFile("yt-dlp not found; downloading bundled copy")
	if err := os.MkdirAll(binDir, 0755); err != nil {
		fmt.Println("Failed to create yt-dlp dir:", err)
		return
	}

	u := "https://github.com/yt-dlp/yt-dlp/releases/latest/download/"
	if goruntime.GOOS == "windows" {
		u += "yt-dlp.exe"
	} else {
		u += "yt-dlp"
	}

	client := &http.Client{Timeout: 180 * time.Second}
	resp, err := client.Get(u)
	if err != nil {
		fmt.Println("yt-dlp download failed:", err)
		logToFile("yt-dlp download failed: " + err.Error())
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		fmt.Println("yt-dlp download HTTP", resp.StatusCode)
		logToFile(fmt.Sprintf("yt-dlp download HTTP %d", resp.StatusCode))
		return
	}

	tmp := localPath + ".part"
	f, err := os.Create(tmp)
	if err != nil {
		fmt.Println("yt-dlp file create failed:", err)
		return
	}
	_, _ = io.Copy(f, resp.Body)
	f.Close()

	if err := os.Rename(tmp, localPath); err == nil {
		if goruntime.GOOS != "windows" {
			os.Chmod(localPath, 0755)
		}
		os.Setenv("PATH", binDir+string(os.PathListSeparator)+os.Getenv("PATH"))
		fmt.Println("yt-dlp downloaded:", localPath)
		logToFile("Bundled yt-dlp ready at " + localPath)
	} else {
		fmt.Println("yt-dlp rename failed:", err)
	}
}

// exportCookiesIfNeeded exports cookies from Chrome only if file doesn't exist
func (a *App) exportCookiesIfNeeded() {
	home, _ := os.UserHomeDir()
	cookiesPath := filepath.Join(home, ".stn_cookies.txt")

	// Skip if cookies already exported
	if _, err := os.Stat(cookiesPath); err == nil {
		fmt.Println("YouTube cookies already available")
		return
	}

	fmt.Println("Exporting YouTube cookies from Chrome...")
	cmd := exec.Command("yt-dlp", "--cookies-from-browser", "chrome",
		"--cookies", cookiesPath,
		"--skip-download",
		"https://www.youtube.com/watch?v=dQw4w9WgXcQ")
	setCmdEnv(cmd)

	if err := cmd.Run(); err != nil {
		fmt.Println("Cookie export failed:", err)
		return
	}

	if _, err := os.Stat(cookiesPath); err == nil {
		fmt.Println("YouTube cookies exported successfully")
	} else {
		fmt.Println("Cookie file not created after export")
	}
}

// ─── Database ─────────────────────────────────────────────────────────────

func (a *App) initDB() {
	home, _ := os.UserHomeDir()
	dbPath := filepath.Join(home, ".stn_downloader.db")
	db, err := sql.Open("sqlite3", dbPath)
	if err != nil {
		fmt.Println("DB Error:", err)
		return
	}
	a.db = db

	query := `CREATE TABLE IF NOT EXISTS downloads (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT,
		url TEXT UNIQUE,
		size TEXT,
		status TEXT,
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);`
	a.db.Exec(query)
}

// ─── Get Downloads ────────────────────────────────────────────────────────

func (a *App) GetDownloads() []map[string]string {
	rows, err := a.db.Query("SELECT name, url, size, status FROM downloads ORDER BY id DESC")
	if err != nil {
		return nil
	}
	defer rows.Close()

	var results []map[string]string
	for rows.Next() {
		var name, url, size, status string
		rows.Scan(&name, &url, &size, &status)
		results = append(results, map[string]string{
			"name":   name,
			"url":    url,
			"size":   size,
			"status": status,
		})
	}
	return results
}

// ─── Pause Download ───────────────────────────────────────────────────────

func (a *App) PauseDownload(url string) {
	a.mu.Lock()
	defer a.mu.Unlock()

	if cancel, ok := a.cancelFuncs[url]; ok {
		cancel()
		delete(a.cancelFuncs, url)
		a.db.Exec("UPDATE downloads SET status='Paused' WHERE url=?", url)
		runtime.EventsEmit(a.ctx, "download_paused", url)
	}
}

// ─── Delete Download ──────────────────────────────────────────────────────

func (a *App) DeleteDownload(url string, fileName string) string {
	_, err := a.db.Exec("DELETE FROM downloads WHERE url = ?", url)
	if err != nil {
		return "DB Error: " + err.Error()
	}

	path := filepath.Join(a.downloadDir, fileName)
	os.Remove(path)
	os.Remove(path + ".part")

	return "Deleted"
}

// ─── Main Download Handler ────────────────────────────────────────────────

func (a *App) DownloadFile(url string, format string) (result string) {
	logToFile("DownloadFile start url=" + url + " format=" + format)
	defer func() {
		if r := recover(); r != nil {
			logToFile("PANIC in DownloadFile: " + fmt.Sprint(r))
			result = "Error: internal error: " + fmt.Sprint(r)
		}
	}()
	defer func() {
		if strings.HasPrefix(result, "Error") {
			logToFile("DownloadFile error url=" + url + " => " + result)
		}
	}()

	ctx, cancel := context.WithCancel(a.ctx)
	a.mu.Lock()
	a.cancelFuncs[url] = cancel
	a.mu.Unlock()

	defer func() {
		a.mu.Lock()
		delete(a.cancelFuncs, url)
		a.mu.Unlock()
	}()
	defer cancel()

	// Explicit generic-source format selected from the quality modal
	if strings.HasPrefix(format, "generic_") {
		return a.downloadGenericVideo(ctx, url, format)
	}

	// YouTube / video site handling
	if isVideoSite(url) || isStreamURL(url) {
		res := ""
		if isVideoSite(url) && !isStreamURL(url) {
			res = a.handleYouTube(ctx, url, format)
		} else {
			res = a.handleStreamURL(ctx, url, format)
		}
		if strings.HasPrefix(res, "Error:") && a.hasGenericSources(ctx, url) {
			fmt.Println("yt-dlp failed for", url, "- falling back to generic web video download")
			return a.downloadGenericVideo(ctx, url, "generic_best")
		}
		return res
	}

	// Direct file download (zip, iso, software, etc.)
	if isDirectFileURL(url) {
		res := a.handleDirectDownload(ctx, url)
		if strings.HasPrefix(res, "Error:") && a.hasGenericSources(ctx, url) {
			return a.downloadGenericVideo(ctx, url, "generic_best")
		}
		return res
	}

	// Unknown URL — could be a webpage that embeds a video (any website).
	// Try to discover a stream first; if none, fall back to direct download.
	if a.hasGenericSources(ctx, url) {
		return a.downloadGenericVideo(ctx, url, "generic_best")
	}
	return a.handleDirectDownload(ctx, url)
}

func isVideoSite(url string) bool {
	sites := []string{
		"youtube.com", "youtu.be", "vimeo.com", "dailymotion.com",
		"facebook.com", "fb.watch", "instagram.com", "twitter.com",
		"x.com", "tiktok.com", "twitch.tv", "reddit.com", "bilibili.com",
		"soundcloud.com", "niazitv.pk", "niaziplay", "urduflix.pk",
		"hotstar.com", "zee5.com", "altbalaji.com", "erosnow.com",
		"viu.com", "iflix.com", "iqiyi.com", "youku.com", "dailymotion",
		"plex.tv", "crunchyroll.com", "funimation.com",
		"streamable.com", "streamtape.com", "rumble.com", "odysee.com",
		"aparat.com", "9gag.com", "imgur.com", "streamable",
		"drive.google.com", "dropbox.com", "mega.nz", "mediafire.com",
	}
	lower := strings.ToLower(url)
	for _, site := range sites {
		if strings.Contains(lower, site) {
			return true
		}
	}
	return false
}

// isStreamURL checks if URL is a direct stream (m3u8, mpd, mp4, etc.)
func isStreamURL(url string) bool {
	lower := strings.ToLower(url)
	streamExts := []string{
		".m3u8", ".mpd", ".mp4", ".webm", ".mkv", ".m4s",
		".ts", ".flv", ".avi", ".mov",
	}
	for _, ext := range streamExts {
		if strings.Contains(lower, ext) {
			return true
		}
	}
	// Also detect common streaming patterns
	if strings.Contains(lower, "/index.m3u8") ||
		strings.Contains(lower, "/master.m3u8") ||
		strings.Contains(lower, "manifest.mpd") ||
		strings.Contains(lower, "playlist.m3u8") {
		return true
	}
	return false
}

// isDirectFileURL reports whether a URL path ends with a known static-file
// extension (so we try a direct download instead of page parsing first).
func isDirectFileURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	ext := strings.ToLower(filepath.Ext(u.Path))
	staticExts := []string{
		".zip", ".rar", ".7z", ".tar", ".gz", ".bz2", ".xz",
		".iso", ".exe", ".msi", ".dmg", ".deb", ".rpm", ".apk",
		".pdf", ".epub", ".doc", ".docx", ".xls", ".xlsx",
		".ppt", ".pptx", ".csv", ".txt", ".md",
		".jpg", ".jpeg", ".png", ".gif", ".bmp", ".webp", ".svg",
		".mp3", ".flac", ".wav", ".ogg", ".m4a", ".aac",
		".apk", ".jar", ".nupkg", ".dll", ".so", ".dylib",
	}
	for _, e := range staticExts {
		if ext == e {
			return true
		}
	}
	return false
}

// ─── Stream URL Handler (m3u8, mpd, mp4 direct links) ────────────────────

func (a *App) handleStreamURL(ctx context.Context, url string, format string) string {
	// Check if yt-dlp is available (Windows-safe: exec.LookPath resolves .exe too)
	if _, err := exec.LookPath("yt-dlp"); err != nil {
		// Fallback to direct download if yt-dlp not available
		return a.handleDirectDownload(ctx, url)
	}

	downloadPath := filepath.Join(a.downloadDir, "%(title)s.%(ext)s")

	// Extract a display name from URL for initial DB entry
	displayName := extractStreamFilename(url)

	// Emit file info immediately
	runtime.EventsEmit(a.ctx, "file_info", map[string]any{
		"url":  url,
		"size": int64(100),
		"name": displayName,
	})

	a.db.Exec("INSERT OR IGNORE INTO downloads (name, url, size, status) VALUES (?, ?, ?, ?)",
		displayName, url, "Stream", "Downloading")

	// Build yt-dlp args — handle m3u8 and other streams
	args := []string{
		"--no-update",
		"--js-runtimes", "deno",
		"--remote-components", "ejs:github",
		"--user-agent", defaultUserAgent,
		"--cookies-from-browser", "chrome",
		"--concurrent-fragments", "8",
		"--fragment-retries", "5",
		"-f", format,
		"--newline",
		"--progress",
		"--print", "after_move:filepath",
		"-o", downloadPath,
		url,
	}

	cmd := exec.CommandContext(ctx, "yt-dlp", args...)
	setCmdEnv(cmd)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		a.db.Exec("UPDATE downloads SET status='Error' WHERE url=?", url)
		return "Error: Failed to create pipe for yt-dlp output"
	}

	stderr, _ := cmd.StderrPipe()

	if err := cmd.Start(); err != nil {
		errMsg := "yt-dlp failed to start: " + err.Error()
		fmt.Println("Stream Error:", errMsg)
		a.db.Exec("UPDATE downloads SET status='Error' WHERE url=?", url)
		return "Error: " + errMsg
	}
	fmt.Println("yt-dlp started for stream:", url)

	// Capture stderr for error reporting
	stderrDone := make(chan string, 1)
	go func() {
		var b strings.Builder
		stderrScanner := bufio.NewScanner(stderr)
		for stderrScanner.Scan() {
			line := stderrScanner.Text()
			b.WriteString(line + "\n")
			fmt.Println("yt-dlp stderr:", line)
		}
		stderrDone <- b.String()
	}()

	// Parse progress output from stdout
	scanner := bufio.NewScanner(stdout)
	percentRegex := regexp.MustCompile(`(\d+\.?\d*)%`)
	speedRegex := regexp.MustCompile(`at\s+([0-9.]+[A-Za-z/s]+)`)

	var finalFilePath string
	for scanner.Scan() {
		line := scanner.Text()

		// Check if this line is the final filepath
		if strings.HasSuffix(line, ".mp4") || strings.HasSuffix(line, ".webm") ||
			strings.HasSuffix(line, ".mkv") || strings.HasSuffix(line, ".m4a") ||
			strings.HasSuffix(line, ".mp3") || strings.HasSuffix(line, ".avi") ||
			strings.HasSuffix(line, ".flv") {
			finalFilePath = line
			continue
		}

		if strings.Contains(line, "%") {
			percentMatch := percentRegex.FindStringSubmatch(line)
			speedMatch := speedRegex.FindStringSubmatch(line)

			if len(percentMatch) > 1 {
				p, _ := strconv.ParseFloat(percentMatch[1], 64)
				currentSpeed := "Calculating..."
				if len(speedMatch) > 1 {
					currentSpeed = speedMatch[1]
				}

				runtime.EventsEmit(a.ctx, "download_progress", map[string]any{
					"url":   url,
					"sent":  p,
					"speed": currentSpeed,
				})
			}
		}
	}

	// Update DB with actual filename if we got it
	if finalFilePath != "" {
		actualName := filepath.Base(finalFilePath)
		a.db.Exec("UPDATE downloads SET name=? WHERE url=?", actualName, url)
		runtime.EventsEmit(a.ctx, "file_info", map[string]any{
			"url":  url,
			"size": int64(100),
			"name": actualName,
		})
	}

	if err := scanner.Err(); err != nil {
		fmt.Println("Scanner error:", err)
	}

	cmdErr := cmd.Wait()
	stderrText := <-stderrDone

	if cmdErr != nil {
		errMsg := strings.TrimSpace(stderrText)
		if errMsg == "" {
			errMsg = cmdErr.Error()
		}
		fmt.Println("yt-dlp stream error:", errMsg)
		a.db.Exec("UPDATE downloads SET status='Error' WHERE url=?", url)
		return "Error: " + errMsg
	}

	a.db.Exec("UPDATE downloads SET status='Completed' WHERE url=?", url)
	return "Done"
}

// extractStreamFilename extracts a display name from a stream URL
func extractStreamFilename(url string) string {
	// Try to get a meaningful name from URL path
	parts := strings.Split(url, "?")
	path := parts[0]
	segments := strings.Split(path, "/")

	// Look for last meaningful segment
	for i := len(segments) - 1; i >= 0; i-- {
		seg := segments[i]
		if seg != "" && seg != "index.m3u8" && seg != "master.m3u8" &&
			!strings.HasSuffix(seg, ".m3u8") && !strings.HasSuffix(seg, ".mpd") &&
			seg != "playlist.m3u8" {
			// Clean up the segment name
			name := strings.ReplaceAll(seg, "-", " ")
			name = strings.ReplaceAll(name, "_", " ")
			if len(name) > 5 {
				return name
			}
		}
	}
	return "Streaming Video"
}

// ─── Direct Download Handler ──────────────────────────────────────────────

func (a *App) handleDirectDownload(ctx context.Context, url string) string {
	client := &http.Client{Timeout: 15 * time.Second}
	req, err := http.NewRequestWithContext(ctx, "HEAD", url, nil)
	if err != nil {
		return "Error: " + err.Error()
	}
	req.Header.Set("User-Agent", defaultUserAgent)

	res, err := client.Do(req)
	if err != nil {
		return "Error: " + err.Error()
	}
	res.Body.Close()

	if res.StatusCode < 200 || res.StatusCode >= 400 {
		return fmt.Sprintf("Error: Server returned HTTP %d %s", res.StatusCode, res.Status)
	}

	size := res.ContentLength
	filename := extractFilename(url, res.Header.Get("Content-Disposition"))

	// Fallback: try GET request if HEAD doesn't give Content-Length
	if size <= 0 {
		getClient := &http.Client{Timeout: 15 * time.Second}
		getReq, getErr := http.NewRequestWithContext(ctx, "GET", url, nil)
		if getErr == nil {
			getReq.Header.Set("User-Agent", defaultUserAgent)
			getRes, getErr := getClient.Do(getReq)
			if getErr == nil {
				size = getRes.ContentLength
				if filename == "Downloaded_File" {
					filename = extractFilename(url, getRes.Header.Get("Content-Disposition"))
				}
				getRes.Body.Close()
			}
		}
	}

	path := filepath.Join(a.downloadDir, filename)

	a.db.Exec("INSERT OR IGNORE INTO downloads (name, url, size, status) VALUES (?, ?, ?, ?)",
		filename, url, formatSize(size), "Downloading")

	runtime.EventsEmit(a.ctx, "file_info", map[string]any{
		"url":  url,
		"size": size,
		"name": filename,
	})

	if size <= 0 {
		return a.simpleDownload(ctx, url, path)
	}

	return a.chunkedDownload(ctx, url, path, size)
}

// ─── Simple Download (Unknown Size) ───────────────────────────────────────

func (a *App) simpleDownload(ctx context.Context, url, path string) string {
	req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
	if err != nil {
		return "Error: " + err.Error()
	}
	req.Header.Set("User-Agent", defaultUserAgent)

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "Error: " + err.Error()
	}
	defer resp.Body.Close()

	file, err := os.Create(path)
	if err != nil {
		return "Error: " + err.Error()
	}
	defer file.Close()

	buf := make([]byte, 64*1024)
	var downloaded int64

	// Progress reporter goroutine — emits every second independently
	done := make(chan struct{})
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				current := atomic.LoadInt64(&downloaded)
				runtime.EventsEmit(a.ctx, "download_progress", map[string]any{
					"url":  url,
					"sent": float64(current),
				})
			}
		}
	}()

	for {
		select {
		case <-ctx.Done():
			close(done)
			a.db.Exec("UPDATE downloads SET status='Paused' WHERE url=?", url)
			return "Paused"
		default:
			n, readErr := resp.Body.Read(buf)
			if n > 0 {
				file.Write(buf[:n])
				atomic.AddInt64(&downloaded, int64(n))
			}

			if readErr == io.EOF {
				close(done)
				// Final progress report
				runtime.EventsEmit(a.ctx, "download_progress", map[string]any{
					"url":  url,
					"sent": float64(downloaded),
				})
				a.db.Exec("UPDATE downloads SET status='Completed' WHERE url=?", url)
				return "Completed"
			}
			if readErr != nil {
				close(done)
				return "Error: " + readErr.Error()
			}
		}
	}
}

// ─── Chunked Download (IDM Style) ────────────────────────────────────────

func (a *App) chunkedDownload(ctx context.Context, url, path string, totalSize int64) string {
	file, err := os.Create(path)
	if err != nil {
		return "Error: " + err.Error()
	}
	file.Truncate(totalSize)
	file.Close()

	numChunks := 8
	chunkSize := totalSize / int64(numChunks)

	var wg sync.WaitGroup
	var mu sync.Mutex
	totalDownloaded := int64(0)

	for i := range numChunks {
		wg.Add(1)
		start := int64(i) * chunkSize
		end := start + chunkSize - 1
		if i == numChunks-1 {
			end = totalSize - 1
		}

		go func(s, e int64) {
			defer wg.Done()
			downloaded := a.downloadChunk(ctx, url, path, s, e)
			mu.Lock()
			totalDownloaded += downloaded
			mu.Unlock()
		}(start, end)
	}

	// Progress reporter
	done := make(chan struct{})
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				mu.Lock()
				current := totalDownloaded
				mu.Unlock()
				runtime.EventsEmit(a.ctx, "download_progress", map[string]any{
					"url":  url,
					"sent": float64(current),
				})
			}
		}
	}()

	wg.Wait()
	close(done)

	// Final progress report
	runtime.EventsEmit(a.ctx, "download_progress", map[string]any{
		"url":  url,
		"sent": float64(totalSize),
	})

	select {
	case <-ctx.Done():
		a.db.Exec("UPDATE downloads SET status='Paused' WHERE url=?", url)
		return "Paused"
	default:
		a.db.Exec("UPDATE downloads SET status='Completed' WHERE url=?", url)
		return "Completed"
	}
}

// ─── Download Single Chunk ────────────────────────────────────────────────

func (a *App) downloadChunk(ctx context.Context, url, path string, start, end int64) int64 {
	req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
	if err != nil {
		return 0
	}
	req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", start, end))
	req.Header.Set("User-Agent", defaultUserAgent)

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0
	}
	defer resp.Body.Close()

	f, err := os.OpenFile(path, os.O_WRONLY, 0644)
	if err != nil {
		return 0
	}
	defer f.Close()

	buf := make([]byte, 64*1024)
	currentOffset := start
	var totalDownloaded int64

	for {
		select {
		case <-ctx.Done():
			return totalDownloaded
		default:
			n, readErr := resp.Body.Read(buf)
			if n > 0 {
				f.WriteAt(buf[:n], currentOffset)
				currentOffset += int64(n)
				totalDownloaded += int64(n)
			}
			if readErr == io.EOF {
				return totalDownloaded
			}
			if readErr != nil {
				return totalDownloaded
			}
		}
	}
}

// ─── YouTube Handler ──────────────────────────────────────────────────────

func (a *App) handleYouTube(ctx context.Context, url string, format string) string {
	// First verify yt-dlp is available (Windows-safe: exec.LookPath resolves .exe too)
	if _, err := exec.LookPath("yt-dlp"); err != nil {
		logToFile("yt-dlp not found on PATH for video: " + url)
		a.db.Exec("UPDATE downloads SET status='Error' WHERE url=?", url)
		return "Error: yt-dlp is not installed. Install it with: pip install yt-dlp"
	}

	downloadPath := filepath.Join(a.downloadDir, "%(title)s.%(ext)s")

	// Emit file info immediately (size=100 signals percentage mode to frontend)
	runtime.EventsEmit(a.ctx, "file_info", map[string]any{
		"url":  url,
		"size": int64(100),
		"name": "Downloading...",
	})

	a.db.Exec("INSERT OR IGNORE INTO downloads (name, url, size, status) VALUES (?, ?, ?, ?)",
		"YouTube Video", url, "YouTube Stream", "Downloading")

	// Build yt-dlp download args — simple and reliable
	args := []string{
		"--no-update",
		"--js-runtimes", "deno",
		"--remote-components", "ejs:github",
		"--user-agent", defaultUserAgent,
		"--cookies-from-browser", "chrome",
		"--concurrent-fragments", "8",
		"--fragment-retries", "5",
		"-f", format,
		"--newline",
		"--progress",
		"--print", "after_move:filepath",
		"-o", downloadPath,
		url,
	}

	cmd := exec.CommandContext(ctx, "yt-dlp", args...)
	setCmdEnv(cmd)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		a.db.Exec("UPDATE downloads SET status='Error' WHERE url=?", url)
		return "Error: Failed to create pipe for yt-dlp output"
	}

	stderr, _ := cmd.StderrPipe()

	if err := cmd.Start(); err != nil {
		errMsg := "yt-dlp failed to start: " + err.Error()
		fmt.Println("YouTube Error:", errMsg)
		a.db.Exec("UPDATE downloads SET status='Error' WHERE url=?", url)
		return "Error: " + errMsg
	}
	fmt.Println("yt-dlp started successfully for:", url)

	// Capture stderr for error reporting — use channel to ensure completion
	stderrDone := make(chan string, 1)
	go func() {
		var b strings.Builder
		stderrScanner := bufio.NewScanner(stderr)
		for stderrScanner.Scan() {
			line := stderrScanner.Text()
			b.WriteString(line + "\n")
			fmt.Println("yt-dlp stderr:", line)
		}
		stderrDone <- b.String()
	}()

	// Parse progress output from stdout
	scanner := bufio.NewScanner(stdout)
	percentRegex := regexp.MustCompile(`(\d+\.?\d*)%`)
	speedRegex := regexp.MustCompile(`at\s+([0-9.]+[A-Za-z/s]+)`)

	hasProgress := false
	var finalFilePath string
	for scanner.Scan() {
		line := scanner.Text()

		// Check if this line is the final filepath (from --print after_move:filepath)
		if strings.HasSuffix(line, ".mp4") || strings.HasSuffix(line, ".webm") ||
			strings.HasSuffix(line, ".mkv") || strings.HasSuffix(line, ".m4a") {
			finalFilePath = line
			continue
		}

		if strings.Contains(line, "%") {
			percentMatch := percentRegex.FindStringSubmatch(line)
			speedMatch := speedRegex.FindStringSubmatch(line)

			if len(percentMatch) > 1 {
				p, _ := strconv.ParseFloat(percentMatch[1], 64)
				currentSpeed := "Calculating..."
				if len(speedMatch) > 1 {
					currentSpeed = speedMatch[1]
				}
				hasProgress = true

				runtime.EventsEmit(a.ctx, "download_progress", map[string]any{
					"url":   url,
					"sent":  p,
					"speed": currentSpeed,
				})
			}
		}
	}

	// Update DB with actual filename if we got it
	if finalFilePath != "" {
		actualName := filepath.Base(finalFilePath)
		a.db.Exec("UPDATE downloads SET name=? WHERE url=?", actualName, url)
		runtime.EventsEmit(a.ctx, "file_info", map[string]any{
			"url":  url,
			"size": int64(100),
			"name": actualName,
		})
	}

	if err := scanner.Err(); err != nil {
		fmt.Println("Scanner error:", err)
	}

	cmdErr := cmd.Wait()

	// Wait for stderr goroutine to finish
	stderrText := <-stderrDone

	if cmdErr != nil {
		errMsg := strings.TrimSpace(stderrText)
		if errMsg == "" {
			errMsg = cmdErr.Error()
		}
		fmt.Println("yt-dlp command error:", errMsg)
		logToFile("yt-dlp error url=" + url + " => " + errMsg)
		a.db.Exec("UPDATE downloads SET status='Error' WHERE url=?", url)
		return "Error: " + errMsg
	}

	if !hasProgress {
		// yt-dlp ran but no progress was captured — likely the URL was invalid
		errMsg := strings.TrimSpace(stderrText)
		if errMsg != "" {
			fmt.Println("yt-dlp no progress:", errMsg)
			a.db.Exec("UPDATE downloads SET status='Error' WHERE url=?", url)
			return "Error: " + errMsg
		}
	}

	a.db.Exec("UPDATE downloads SET status='Completed' WHERE url=?", url)
	return "Done"
}

// ─── Playlist Detection ──────────────────────────────────────────────────

func isYouTubePlaylist(url string) bool {
	lower := strings.ToLower(url)
	return strings.Contains(lower, "youtube.com/playlist") ||
		strings.Contains(lower, "list=") ||
		(strings.Contains(lower, "youtube.com") && strings.Contains(lower, "list="))
}

// ─── Get Playlist Info (yt-dlp) ──────────────────────────────────────────

func (a *App) GetPlaylistInfo(url string) []map[string]string {
	args := append(a.buildYouTubeFlags(),
		"--flat-playlist",
		"--print", "%(title)s|||%(url)s",
		"--no-warnings",
		"--ignore-errors",
		"--no-update",
		url,
	)

	cmd := exec.Command("yt-dlp", args...)
	setCmdEnv(cmd)

	output, err := cmd.Output()
	if err != nil {
		fmt.Println("yt-dlp playlist error:", err)
		return nil
	}

	var videos []map[string]string
	lines := strings.Split(strings.TrimSpace(string(output)), "\n")
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		parts := strings.SplitN(line, "|||", 2)
		if len(parts) == 2 {
			videos = append(videos, map[string]string{
				"title": parts[0],
				"url":   parts[1],
			})
		}
	}

	fmt.Printf("Found %d videos in playlist\n", len(videos))
	return videos
}

// ─── Download Playlist (yt-dlp) ──────────────────────────────────────────

func (a *App) DownloadPlaylist(playlistUrl string, format string) string {
	// Fetch playlist info first
	videos := a.GetPlaylistInfo(playlistUrl)
	if len(videos) == 0 {
		return "Error: No videos found in playlist or failed to fetch playlist info"
	}

	// Emit playlist started event
	runtime.EventsEmit(a.ctx, "playlist_started", map[string]any{
		"url":    playlistUrl,
		"total":  len(videos),
		"videos": videos,
	})

	// Insert playlist entry in DB
	a.db.Exec("INSERT OR IGNORE INTO downloads (name, url, size, status) VALUES (?, ?, ?, ?)",
		"Playlist ("+strconv.Itoa(len(videos))+" videos)", playlistUrl, "Playlist", "Downloading")

	// Download videos sequentially
	completed := 0
	failed := 0

	for i, video := range videos {
		videoUrl := video["url"]
		videoTitle := video["title"]

		// Emit video progress event
		runtime.EventsEmit(a.ctx, "playlist_video_progress", map[string]any{
			"playlist_url": playlistUrl,
			"index":        i + 1,
			"total":        len(videos),
			"title":        videoTitle,
			"url":          videoUrl,
		})

		// Download the video using yt-dlp
		err := a.downloadSingleVideo(videoUrl, format)
		if err != nil {
			failed++
			runtime.EventsEmit(a.ctx, "playlist_video_error", map[string]any{
				"playlist_url": playlistUrl,
				"index":        i + 1,
				"total":        len(videos),
				"title":        videoTitle,
				"url":          videoUrl,
				"error":        err.Error(),
			})
			fmt.Printf("Playlist video %d/%d failed: %s - %v\n", i+1, len(videos), videoTitle, err)
		} else {
			completed++
			runtime.EventsEmit(a.ctx, "playlist_video_completed", map[string]any{
				"playlist_url": playlistUrl,
				"index":        i + 1,
				"total":        len(videos),
				"title":        videoTitle,
				"url":          videoUrl,
			})
			fmt.Printf("Playlist video %d/%d completed: %s\n", i+1, len(videos), videoTitle)
		}
	}

	// Emit playlist completed event
	status := "Completed"
	if failed > 0 {
		status = "Partially Completed"
	}

	a.db.Exec("UPDATE downloads SET status=? WHERE url=?", status, playlistUrl)

	runtime.EventsEmit(a.ctx, "playlist_completed", map[string]any{
		"url":       playlistUrl,
		"total":     len(videos),
		"completed": completed,
		"failed":    failed,
		"status":    status,
	})

	if failed > 0 {
		return fmt.Sprintf("Playlist completed: %d/%d videos downloaded, %d failed", completed, len(videos), failed)
	}

	return fmt.Sprintf("Playlist completed: All %d videos downloaded successfully", len(videos))
}

// ─── Download Single Video (for playlist) ────────────────────────────────

func (a *App) downloadSingleVideo(url string, format string) error {
	ctx, cancel := context.WithTimeout(a.ctx, 30*time.Minute)
	defer cancel()

	downloadPath := filepath.Join(a.downloadDir, "%(title)s.%(ext)s")

	args := []string{
		"--no-update",
		"--js-runtimes", "deno",
		"--remote-components", "ejs:github",
		"--user-agent", defaultUserAgent,
		"--cookies-from-browser", "chrome",
		"-f", format,
		"--newline",
		"--progress",
		"-o", downloadPath,
		url,
	}

	cmd := exec.CommandContext(ctx, "yt-dlp", args...)
	setCmdEnv(cmd)

	output, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("yt-dlp failed: %s - %s", err.Error(), strings.TrimSpace(string(output)))
	}

	return nil
}

// ─── Get Video Formats ────────────────────────────────────────────────────

// GetVideoFormats returns the quality list for a video URL. It asks yt-dlp
// first (covers YouTube, Vimeo, Dailymotion, etc.), then falls back to
// discovering stream URLs from the page itself for any other website.
func (a *App) GetVideoFormats(url string) []map[string]string {
	if formats := a.tryYtDlpFormats(url); len(formats) > 0 {
		return formats
	}
	if generic := a.genericFormats(url); len(generic) > 0 {
		return generic
	}
	return a.getDefaultFormats()
}

func (a *App) tryYtDlpFormats(url string) []map[string]string {
	args := append(a.buildYouTubeFlags(), "-j", url)
	cmd := exec.Command("yt-dlp", args...)
	setCmdEnv(cmd)
	output, err := cmd.Output()
	if err != nil {
		// If yt-dlp fails, try with a simpler command
		simpleArgs := append(a.buildYouTubeFlags(), "--list-formats", url)
		simpleCmd := exec.Command("yt-dlp", simpleArgs...)
		setCmdEnv(simpleCmd)
		simpleOutput, simpleErr := simpleCmd.Output()
		if simpleErr != nil {
			return nil
		}
		// Parse the list formats output
		return a.parseFormatList(string(simpleOutput))
	}

	// Parse JSON output for actual formats
	return a.parseFormatJSON(string(output))
}

func (a *App) parseFormatJSON(jsonStr string) []map[string]string {
	var formats []map[string]string

	// Simple JSON parsing for format list
	// Look for format_id and format_note patterns
	idRegex := regexp.MustCompile(`"format_id"\s*:\s*"([^"]+)"`)
	extRegex := regexp.MustCompile(`"ext"\s*:\s*"([^"]+)"`)
	noteRegex := regexp.MustCompile(`"format_note"\s*:\s*"([^"]+)"`)
	heightRegex := regexp.MustCompile(`"height"\s*:\s*(\d+)`)

	ids := idRegex.FindAllStringSubmatch(jsonStr, -1)
	exts := extRegex.FindAllStringSubmatch(jsonStr, -1)
	notes := noteRegex.FindAllStringSubmatch(jsonStr, -1)
	heights := heightRegex.FindAllStringSubmatch(jsonStr, -1)

	if len(ids) > 0 {
		for i, idMatch := range ids {
			if i >= 20 { // Limit to 20 formats
				break
			}
			ext := "mp4"
			if i < len(exts) {
				ext = exts[i][1]
			}
			quality := "Unknown"
			if i < len(notes) {
				quality = notes[i][1]
			}
			if i < len(heights) && heights[i][1] != "0" {
				quality = heights[i][1] + "p"
			}

			formats = append(formats, map[string]string{
				"id":      idMatch[1],
				"quality": quality,
				"ext":     ext,
			})
		}
	}

	if len(formats) > 0 {
		return formats
	}
	return a.getDefaultFormats()
}

func (a *App) parseFormatList(listOutput string) []map[string]string {
	var formats []map[string]string

	lines := strings.Split(listOutput, "\n")
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if strings.Contains(line, "mp4") || strings.Contains(line, "webm") ||
			strings.Contains(line, "audio") {
			parts := strings.Fields(line)
			if len(parts) >= 2 {
				formats = append(formats, map[string]string{
					"id":      parts[0],
					"quality": line,
					"ext":     "mp4",
				})
			}
		}
	}

	if len(formats) > 0 {
		return formats
	}
	return a.getDefaultFormats()
}

func (a *App) getDefaultFormats() []map[string]string {
	return []map[string]string{
		{"id": "bestvideo[height<=1080]+bestaudio/best", "quality": "1080p Full HD", "ext": "mp4"},
		{"id": "bestvideo[height<=720]+bestaudio/best", "quality": "720p HD", "ext": "mp4"},
		{"id": "bestvideo[height<=480]+bestaudio/best", "quality": "480p SD", "ext": "mp4"},
		{"id": "18", "quality": "360p Low", "ext": "mp4"},
		{"id": "bestaudio", "quality": "Audio Only", "ext": "m4a"},
		{"id": "best", "quality": "Auto Best", "ext": "mp4"},
	}
}

// ─── Generic Web Video Downloader ─────────────────────────────────────────
//
// yt-dlp natively supports the big video sites (YouTube, Vimeo, Dailymotion,
// etc.), but many sites (OTT players like niazitv.pk, embedded players,
// etc.) are NOT supported and fall back to a "generic" extractor that often
// fails with HTTP 403. The generic engine below handles those cases: it
// fetches the page like a browser, hunts for the real stream URL(s) the
// player would use (m3u8 / mpd / mp4 / webm), and downloads them directly.

type mediaSource struct {
	URL      string  // absolute media URL (m3u8 / mpd / mp4 / webm ...)
	Kind     string  // hls | dash | mp4 | webm | mkv | audio | unknown
	Referer  string  // page the media was discovered on (used for the Referer retry)
	Quality  string  // human-readable resolution e.g. "720p"
	Duration float64 // seconds (0 if unknown) — used by the ffmpeg fallback
}

var (
	mediaURLLikeRe = regexp.MustCompile(`(?i)(?:https?:)?//[^\s"'<>\\]+?\.(?:m3u8|mpd|mp4|webm|mkv|m4v|ts|flv)(?:[?#][^\s"'<>\\]*)?`)
	mediaExtRe     = regexp.MustCompile(`(?i)\.(?:m3u8|mpd|mp4|webm|mkv|m4v|ts|flv)(?:$|[?#])`)
	htmlMediaSrcRe = regexp.MustCompile(`(?i)["'](?:url|src|file|video_url|playlist_url|hls_url)["']\s*[:=]\s*["']([^"']+\.(?:m3u8|mpd|mp4|webm|mkv)[^"']*)["']`)
	iframeSrcRe    = regexp.MustCompile(`(?i)<iframe[^>]+src\s*=\s*["']([^"']+)["']`)
	resolutionRe   = regexp.MustCompile(`(?i)RESOLUTION=\d+x(\d+)`)
	extinfRe       = regexp.MustCompile(`(?i)#EXTINF:\s*([\d.]+)`)
)

func kindFromURL(u string) string {
	lower := strings.ToLower(u)
	switch {
	case strings.Contains(lower, ".m3u8"):
		return "hls"
	case strings.Contains(lower, ".mpd"):
		return "dash"
	case strings.Contains(lower, ".mp4"):
		return "mp4"
	case strings.Contains(lower, ".webm"):
		return "webm"
	case strings.Contains(lower, ".mkv"):
		return "mkv"
	case strings.Contains(lower, ".m4a") || strings.Contains(lower, ".mp3") || strings.Contains(lower, ".aac") || strings.Contains(lower, ".flac"):
		return "audio"
	default:
		return "unknown"
	}
}

func extForKind(k string) string {
	switch k {
	case "webm":
		return "webm"
	case "mkv":
		return "mkv"
	case "audio":
		return "m4a"
	default:
		return "mp4"
	}
}

func resolveMediaURL(base, ref string) string {
	if ref == "" {
		return ""
	}
	if strings.HasPrefix(ref, "//") {
		ref = "https:" + ref
	}
	if strings.HasPrefix(ref, "http://") || strings.HasPrefix(ref, "https://") {
		return ref
	}
	baseURL, err := url.Parse(base)
	if err != nil {
		return ref
	}
	refURL, err := url.Parse(ref)
	if err != nil {
		return ref
	}
	return baseURL.ResolveReference(refURL).String()
}

func sameHost(a, b string) bool {
	ua, erra := url.Parse(a)
	ub, errb := url.Parse(b)
	if erra != nil || errb != nil {
		return false
	}
	return strings.EqualFold(ua.Host, ub.Host)
}

// fetchPageBytes GETs a URL like a browser and returns the body (capped at
// 4MB), the final URL after redirects, and the response Content-Type.
func fetchPageBytes(ctx context.Context, pageURL string) (body []byte, finalURL string, contentType string, err error) {
	client := &http.Client{Timeout: 25 * time.Second}
	req, err := http.NewRequestWithContext(ctx, "GET", pageURL, nil)
	if err != nil {
		return nil, pageURL, "", err
	}
	req.Header.Set("User-Agent", defaultUserAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/vnd.apple.mpegurl,*/*;q=0.8")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")
	res, err := client.Do(req)
	if err != nil {
		return nil, pageURL, "", err
	}
	defer res.Body.Close()
	ct := res.Header.Get("Content-Type")
	final := pageURL
	if res.Request != nil && res.Request.URL != nil {
		final = res.Request.URL.String()
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if err != nil {
		return nil, final, ct, err
	}
	return b, final, ct, nil
}

// probeStreamInfo fetches a small HLS playlist to learn resolution/duration.
func (a *App) probeStreamInfo(ctx context.Context, src *mediaSource) {
	if src.Kind != "hls" {
		return
	}
	body, _, _, err := fetchPageBytes(ctx, src.URL)
	if err != nil || len(body) == 0 {
		return
	}
	text := string(body)
	if !strings.HasPrefix(strings.TrimSpace(text), "#EXT") {
		return
	}
	h := 0
	for _, m := range resolutionRe.FindAllStringSubmatch(text, -1) {
		if v, e := strconv.Atoi(m[1]); e == nil && v > h {
			h = v
		}
	}
	if h > 0 {
		src.Quality = fmt.Sprintf("%dp", h)
	}
	if !strings.Contains(text, "#EXT-X-STREAM-INF") {
		duration := 0.0
		for _, m := range extinfRe.FindAllStringSubmatch(text, -1) {
			if v, e := strconv.ParseFloat(m[1], 64); e == nil {
				duration += v
			}
		}
		src.Duration = duration
	}
}

// discoverMediaSources crawls a webpage (and its iframes) looking for real
// playable stream URLs. Results are cached per page URL.
func (a *App) discoverMediaSources(ctx context.Context, pageURL string) []mediaSource {
	a.mu.Lock()
	if cached, ok := a.sourceCache[pageURL]; ok {
		a.mu.Unlock()
		return cached
	}
	a.mu.Unlock()

	seen := map[string]bool{}
	var sources []mediaSource
	pageFetches := 0

	// dedupeKey collapses equivalent media URLs: two URLs that share the same
	// host+path are treated as one stream (query params like ?token= are just
	// session tokens, not different renditions).
	dedupeKey := func(u string) string {
		parsed, err := url.Parse(u)
		if err != nil {
			return u
		}
		return strings.ToLower(parsed.Scheme + "://" + parsed.Host + parsed.Path)
	}

	addURL := func(u string, ref string) {
		if u == "" {
			return
		}
		abs := resolveMediaURL(ref, u)
		if abs == "" || !mediaExtRe.MatchString(abs) {
			return
		}
		key := dedupeKey(abs)
		if seen[key] {
			return
		}
		seen[key] = true
		sources = append(sources, mediaSource{URL: abs, Kind: kindFromURL(abs), Referer: ref})
	}

	var crawlPage func(page string, depth int)
	crawlPage = func(page string, depth int) {
		if pageFetches >= 8 || depth > 2 {
			return
		}
		pageFetches++
		body, finalURL, contentType, err := fetchPageBytes(ctx, page)
		if err != nil || len(body) == 0 {
			return
		}

		// The page itself is a media file, or served as a video type.
		if mediaExtRe.MatchString(finalURL) ||
			strings.HasPrefix(strings.ToLower(contentType), "video/") ||
			strings.Contains(strings.ToLower(contentType), "mpegurl") ||
			strings.Contains(strings.ToLower(contentType), "dash+xml") {
			addURL(finalURL, finalURL)
			return
		}

		text := string(body)

		// Bare stream URLs found in HTML/JS.
		for _, m := range mediaURLLikeRe.FindAllString(text, -1) {
			addURL(m, finalURL)
		}
		// Common player JSON: "url":"...m3u8...", file:"...mp4...", etc.
		for _, m := range htmlMediaSrcRe.FindAllStringSubmatch(text, -1) {
			addURL(m[1], finalURL)
		}
		// Recurse into iframes (cross-origin embeds only at the top level).
		for _, m := range iframeSrcRe.FindAllStringSubmatch(text, -1) {
			frameURL := resolveMediaURL(finalURL, m[1])
			if frameURL == "" {
				continue
			}
			if sameHost(frameURL, finalURL) || depth == 0 {
				crawlPage(frameURL, depth+1)
			}
		}
	}

	crawlPage(pageURL, 0)

	// Probe the first HLS source for resolution/duration (single cheap fetch).
	for i := range sources {
		if sources[i].Kind == "hls" {
			a.probeStreamInfo(ctx, &sources[i])
		}
		break
	}

	a.mu.Lock()
	a.sourceCache[pageURL] = sources
	a.mu.Unlock()
	return sources
}

// hasGenericSources checks whether any playable stream can be found on a page.
func (a *App) hasGenericSources(ctx context.Context, pageURL string) bool {
	return len(a.discoverMediaSources(ctx, pageURL)) > 0
}

// genericFormats builds the quality-modal format list from discovered sources.
func (a *App) genericFormats(pageURL string) []map[string]string {
	ctx := a.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	sources := a.discoverMediaSources(ctx, pageURL)
	if len(sources) == 0 {
		return nil
	}
	formats := []map[string]string{
		{"id": "generic_best", "quality": "Best Available (Auto)", "ext": "mp4"},
	}
	for i, s := range sources {
		label := s.kindLabel()
		formats = append(formats, map[string]string{
			"id":      fmt.Sprintf("generic_%d", i),
			"quality": fmt.Sprintf("Web Stream %d · %s", i+1, label),
			"ext":     extForKind(s.Kind),
		})
	}
	return formats
}

func (s mediaSource) kindLabel() string {
	if s.Quality != "" {
		switch s.Kind {
		case "hls":
			return s.Quality + " (HLS)"
		case "dash":
			return s.Quality + " (DASH)"
		default:
			return s.Quality
		}
	}
	switch s.Kind {
	case "hls":
		return "HLS stream"
	case "dash":
		return "DASH stream"
	case "mp4":
		return "MP4 file"
	case "webm":
		return "WebM file"
	case "mkv":
		return "MKV file"
	case "audio":
		return "Audio"
	default:
		return "Video"
	}
}

// ─── Generic Download Execution ───────────────────────────────────────────

// downloadGenericVideo downloads a stream discovered on a page.
// format is either "generic_best" or "generic_<index>" (from the quality modal).
func (a *App) downloadGenericVideo(ctx context.Context, pageURL, format string) string {
	sources := a.discoverMediaSources(ctx, pageURL)
	if len(sources) == 0 {
		return "Error: No downloadable video source was found on this page"
	}

	candidates := make([]mediaSource, 0, len(sources))
	if strings.HasPrefix(format, "generic_") && format != "generic_best" {
		idxStr := strings.TrimPrefix(format, "generic_")
		if idx, err := strconv.Atoi(idxStr); err == nil && idx >= 0 && idx < len(sources) {
			candidates = append(candidates, sources[idx])
		}
	}
	if len(candidates) == 0 {
		candidates = sources // "generic_best" → try sources in order
	}

	// Row is keyed by the ORIGINAL page URL (matches the frontend's row).
	a.db.Exec("INSERT OR IGNORE INTO downloads (name, url, size, status) VALUES (?, ?, ?, ?)",
		"Web Video", pageURL, "Web Video", "Downloading")
	a.emit("file_info", map[string]any{
		"url":  pageURL,
		"size": int64(100),
		"name": "Web Video",
	})

	var lastErr string
	for _, src := range candidates {
		if !ytDlpAvailable(ctx) {
			lastErr = a.ffmpegMediaDownload(ctx, src, pageURL)
		} else {
			lastErr = a.ytDlpMediaAttempt(ctx, src, pageURL)
		}
		if lastErr == "" {
			a.db.Exec("UPDATE downloads SET status='Completed' WHERE url=?", pageURL)
			fmt.Println("Generic web video download completed:", src.URL)
			return "Done"
		}
		fmt.Println("Generic web video attempt failed:", src.URL, "-", lastErr)
	}

	a.db.Exec("UPDATE downloads SET status='Error' WHERE url=?", pageURL)
	return "Error: " + lastErr
}

func ytDlpAvailable(ctx context.Context) bool {
	_, err := exec.LookPath("yt-dlp")
	return err == nil
}

// emit is a nil-safe wrapper around runtime.EventsEmit.
func (a *App) emit(event string, data any) {
	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, event, data)
	}
}

// ytDlpMediaAttempt downloads a single discovered stream with yt-dlp. It
// retries with a Referer header (required by many CDNs) and then without
// cookies (a few CDNs reject cookie-laden requests). Returns "" on success.
func (a *App) ytDlpMediaAttempt(ctx context.Context, src mediaSource, eventURL string) string {
	downloadPath := filepath.Join(a.downloadDir, "%(title)s.%(ext)s")
	base := []string{
		"--no-update",
		"--js-runtimes", "deno",
		"--user-agent", defaultUserAgent,
		"--concurrent-fragments", "8",
		"--fragment-retries", "5",
		"-f", "bv*+ba/b",
		"--newline", "--progress",
		"--print", "after_move:filepath",
	}

	attempts := [][]string{
		// 1. Standard: browser cookies (matches the rest of the app).
		append(append([]string{}, base...), "--cookies-from-browser", "chrome", "-o", downloadPath, src.URL),
		// 2. With Referer (some CDNs require it).
		append(append([]string{}, base...), "--referer", src.Referer, "-o", downloadPath, src.URL),
		// 3. Plain (no cookies, no referer) for CDNs that reject both.
		append(append([]string{}, base...), "-o", downloadPath, src.URL),
	}

	var lastErr string
	for _, args := range attempts {
		errMsg := a.runYtDlpProgress(ctx, args, eventURL)
		if errMsg == "" {
			return ""
		}
		lastErr = errMsg
		if strings.Contains(lastErr, "already downloaded") {
			return ""
		}
	}
	return lastErr
}

// runYtDlpProgress streams yt-dlp progress to the frontend under the
// eventURL key. It returns "" on success, or an error message on failure.
func (a *App) runYtDlpProgress(ctx context.Context, args []string, eventURL string) string {
	cmd := exec.CommandContext(ctx, "yt-dlp", args...)
	setCmdEnv(cmd)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return "Failed to create pipe: " + err.Error()
	}
	stderr, _ := cmd.StderrPipe()

	if err := cmd.Start(); err != nil {
		return "yt-dlp failed to start: " + err.Error()
	}

	stderrDone := make(chan string, 1)
	go func() {
		var b strings.Builder
		sc := bufio.NewScanner(stderr)
		for sc.Scan() {
			b.WriteString(sc.Text() + "\n")
		}
		stderrDone <- b.String()
	}()

	percentRegex := regexp.MustCompile(`(\d+\.?\d*)%`)
	speedRegex := regexp.MustCompile(`at\s+([0-9.]+[A-Za-z/s]+)`)
	var finalPath string

	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 1024*1024), 3*1024*1024)
	for scanner.Scan() {
		line := scanner.Text()

		// Final filepath emitted by --print after_move:filepath.
		if strings.HasSuffix(line, ".mp4") || strings.HasSuffix(line, ".webm") ||
			strings.HasSuffix(line, ".mkv") || strings.HasSuffix(line, ".m4a") ||
			strings.HasSuffix(line, ".mov") || strings.HasSuffix(line, ".mp3") {
			finalPath = line
			continue
		}

		if strings.Contains(line, "%") {
			if pm := percentRegex.FindStringSubmatch(line); len(pm) > 1 {
				p, _ := strconv.ParseFloat(pm[1], 64)
				speed := "Calculating..."
				if sm := speedRegex.FindStringSubmatch(line); len(sm) > 1 {
					speed = sm[1]
				}
				a.emit("download_progress", map[string]any{
					"url":   eventURL,
					"sent":  p,
					"speed": speed,
				})
			}
		}
	}
	_ = scanner.Err()

	cmdErr := cmd.Wait()
	stderrText := <-stderrDone

	if cmdErr != nil {
		msg := strings.TrimSpace(stderrText)
		if msg == "" {
			msg = cmdErr.Error()
		}
		return msg
	}

	if finalPath != "" {
		actualName := filepath.Base(finalPath)
		a.db.Exec("UPDATE downloads SET name=? WHERE url=?", actualName, eventURL)
		a.emit("file_info", map[string]any{
			"url":  eventURL,
			"size": int64(100),
			"name": actualName,
		})
	}
	return ""
}

// ffmpegMediaDownload is the last-resort generic downloader (only used when
// yt-dlp is missing). It demuxes/remuxes an HLS/DASH/MP4 stream to MP4
// without re-encoding, streaming progress to the frontend.
func (a *App) ffmpegMediaDownload(ctx context.Context, src mediaSource, eventURL string) string {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		return "Neither yt-dlp nor ffmpeg is available"
	}

	out := filepath.Join(a.downloadDir, fmt.Sprintf("web-video-%d.mp4", time.Now().Unix()))
	args := []string{
		"-y", "-loglevel", "error", "-nostats",
		"-user_agent", defaultUserAgent,
		"-i", src.URL,
		"-c", "copy", "-movflags", "+faststart",
		"-progress", "pipe:1",
		out,
	}
	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	setCmdEnv(cmd)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return "ffmpeg pipe error: " + err.Error()
	}
	if err := cmd.Start(); err != nil {
		return "ffmpeg failed to start: " + err.Error()
	}

	scanner := bufio.NewScanner(stdout)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(line, "out_time=") || src.Duration <= 0 {
			continue
		}
		t := strings.TrimPrefix(line, "out_time=")
		if t == "N/A" {
			continue
		}
		parts := strings.Split(t, ":")
		if len(parts) == 3 {
			h, _ := strconv.ParseFloat(parts[0], 64)
			m, _ := strconv.ParseFloat(parts[1], 64)
			s, _ := strconv.ParseFloat(parts[2], 64)
			pct := (h*3600 + m*60 + s) / src.Duration * 100
			if pct > 100 {
				pct = 100
			}
			a.emit("download_progress", map[string]any{
				"url":   eventURL,
				"sent":  pct,
				"speed": "ffmpeg",
			})
		}
	}
	_ = scanner.Err()

	cmdErr := cmd.Wait()
	if cmdErr != nil {
		a.db.Exec("UPDATE downloads SET status='Error' WHERE url=?", eventURL)
		return "ffmpeg error: " + cmdErr.Error()
	}

	name := filepath.Base(out)
	a.db.Exec("UPDATE downloads SET name=? WHERE url=?", name, eventURL)
	a.emit("file_info", map[string]any{
		"url":  eventURL,
		"size": int64(100),
		"name": name,
	})
	return ""
}

// ─── Utility Functions ────────────────────────────────────────────────────

func (a *App) buildYouTubeFlags() []string {
	flags := []string{
		"--no-update",
		"--js-runtimes", "deno",
		"--remote-components", "ejs:github",
		"--user-agent", defaultUserAgent,
		"--cookies-from-browser", "chrome",
	}
	return flags
}

func extractFilename(url, contentDisposition string) string {
	if contentDisposition != "" {
		re := regexp.MustCompile(`filename="?([^";\n]+)"?`)
		matches := re.FindStringSubmatch(contentDisposition)
		if len(matches) > 1 {
			return strings.TrimSpace(matches[1])
		}
	}

	parts := strings.Split(url, "?")
	path := parts[0]
	segments := strings.Split(path, "/")
	filename := segments[len(segments)-1]

	// Remove common prefixes/suffixes that aren't part of the filename
	filename = strings.TrimPrefix(filename, "redirect/")
	filename = strings.TrimPrefix(filename, "download/")

	if len(filename) > 80 || !strings.Contains(filename, ".") {
		// Try to generate a better name from the URL
		return generateFilenameFromURL(url)
	}
	return filename
}

// generateFilenameFromURL creates a reasonable filename from a URL
func generateFilenameFromURL(url string) string {
	parts := strings.Split(url, "?")
	path := parts[0]
	segments := strings.Split(path, "/")

	// Try to find the last meaningful segment
	for i := len(segments) - 1; i >= 0; i-- {
		seg := segments[i]
		if seg != "" && len(seg) > 3 {
			// Clean up the segment
			cleaned := strings.ReplaceAll(seg, "-", " ")
			cleaned = strings.ReplaceAll(cleaned, "_", " ")
			// Limit length
			if len(cleaned) > 60 {
				cleaned = cleaned[:60]
			}
			return cleaned
		}
	}
	return "Downloaded_File"
}

func formatSize(size int64) string {
	if size <= 0 {
		return "Unknown"
	}
	units := []string{"B", "KB", "MB", "GB", "TB"}
	i := 0
	for size >= 1024 && i < len(units)-1 {
		size /= 1024
		i++
	}
	return fmt.Sprintf("%.1f %s", float64(size), units[i])
}
