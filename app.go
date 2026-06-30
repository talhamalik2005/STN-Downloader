package main

import (
	"bufio"
	"context"
	"database/sql"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

const defaultUserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

type App struct {
	ctx         context.Context
	db          *sql.DB
	cancelFuncs map[string]context.CancelFunc
	mu          sync.Mutex
	downloadDir string
}

func NewApp() *App {
	home, _ := os.UserHomeDir()
	return &App{
		cancelFuncs: make(map[string]context.CancelFunc),
		downloadDir: filepath.Join(home, "Downloads"),
	}
}

// setCmdEnv sets the PATH to include deno and yt-dlp locations
func setCmdEnv(cmd *exec.Cmd) {
	home, _ := os.UserHomeDir()
	denoPath := filepath.Join(home, ".deno", "bin")
	localBin := filepath.Join(home, ".local", "bin")

	// Build new PATH with deno and local bin prepended
	currentPath := os.Getenv("PATH")
	newPath := denoPath + ":" + localBin + ":" + currentPath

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
		if url != "" {
			runtime.EventsEmit(a.ctx, "link_from_extension", url)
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

	// Export YouTube cookies from Chrome if not already exported
	go a.exportCookiesIfNeeded()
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

func (a *App) DownloadFile(url string, format string) string {
	ctx, cancel := context.WithCancel(a.ctx)
	a.mu.Lock()
	a.cancelFuncs[url] = cancel
	a.mu.Unlock()

	defer func() {
		a.mu.Lock()
		delete(a.cancelFuncs, url)
		a.mu.Unlock()
	}()

	// YouTube / video site handling
	if isVideoSite(url) {
		return a.handleYouTube(ctx, url, format)
	}

	// Direct download
	return a.handleDirectDownload(ctx, url)
}

func isVideoSite(url string) bool {
	sites := []string{
		"youtube.com", "youtu.be", "vimeo.com", "dailymotion.com",
		"facebook.com", "fb.watch", "instagram.com", "twitter.com",
		"x.com", "tiktok.com", "twitch.tv", "reddit.com", "bilibili.com",
		"soundcloud.com",
	}
	lower := strings.ToLower(url)
	for _, site := range sites {
		if strings.Contains(lower, site) {
			return true
		}
	}
	return false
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
	// First verify yt-dlp is available
	checkCmd := exec.CommandContext(ctx, "which", "yt-dlp")
	setCmdEnv(checkCmd)
	if err := checkCmd.Run(); err != nil {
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
		"--user-agent", defaultUserAgent,
		"--cookies-from-browser", "chrome",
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

// ─── Get Video Formats (yt-dlp) ──────────────────────────────────────────

func (a *App) GetVideoFormats(url string) []map[string]string {
	args := append(a.buildYouTubeFlags(), "-j", url)
	cmd := exec.Command("yt-dlp", args...)
	setCmdEnv(cmd)
	_, err := cmd.Output()
	if err != nil {
		return a.getDefaultFormats()
	}

	// TODO: Parse actual format list from yt-dlp JSON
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

// ─── Utility Functions ────────────────────────────────────────────────────

func (a *App) buildYouTubeFlags() []string {
	flags := []string{
		"--no-update",
		"--js-runtimes", "deno",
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

	if len(filename) > 80 || !strings.Contains(filename, ".") {
		return "Downloaded_File"
	}
	return filename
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
