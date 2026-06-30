/**
 * STN Downloader - Professional Content Script
 * Detects videos, audio, documents, and software download links on ALL websites.
 * Shows IDM-style floating download panel with format/quality/size information.
 */

(function () {
  'use strict';

  // ─── Configuration ───────────────────────────────────────────────────────
  const STN_SERVER = 'http://localhost:9981';
  const SCAN_INTERVAL = 2000;
  const PANEL_HIDE_DELAY = 300;

  // File type categories with icons and colors
  const FILE_TYPES = {
    video: {
      exts: ['mp4', 'webm', 'mkv', 'avi', 'mov', 'flv', 'wmv', 'm4v', '3gp', 'ts', 'mpg', 'mpeg', 'ogv'],
      icon: '🎬',
      color: '#e74c3c',
      label: 'Video'
    },
    audio: {
      exts: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'wma', 'm4a', 'opus', 'aiff'],
      icon: '🎵',
      color: '#9b59b6',
      label: 'Audio'
    },
    document: {
      exts: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'rtf', 'odt', 'csv'],
      icon: '📄',
      color: '#3498db',
      label: 'Document'
    },
    archive: {
      exts: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'tar.gz', 'tar.bz2'],
      icon: '📦',
      color: '#f39c12',
      label: 'Archive'
    },
    software: {
      exts: ['exe', 'msi', 'dmg', 'app', 'deb', 'rpm', 'apk', 'snap', 'flatpak'],
      icon: '💻',
      color: '#27ae60',
      label: 'Software'
    },
    image: {
      exts: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'svg', 'webp', 'ico', 'tiff', 'psd'],
      icon: '🖼️',
      color: '#1abc9c',
      label: 'Image'
    }
  };

  // YouTube / video site patterns
  const VIDEO_SITES = [
    { pattern: /youtube\.com|youtu\.be/i, name: 'YouTube' },
    { pattern: /vimeo\.com/i, name: 'Vimeo' },
    { pattern: /dailymotion\.com/i, name: 'Dailymotion' },
    { pattern: /facebook\.com|fb\.watch/i, name: 'Facebook' },
    { pattern: /instagram\.com/i, name: 'Instagram' },
    { pattern: /twitter\.com|x\.com/i, name: 'Twitter/X' },
    { pattern: /tiktok\.com/i, name: 'TikTok' },
    { pattern: /twitch\.tv/i, name: 'Twitch' },
    { pattern: /reddit\.com/i, name: 'Reddit' },
    { pattern: /bilibili\.com/i, name: 'Bilibili' },
    { pattern: /soundcloud\.com/i, name: 'SoundCloud' },
    { pattern: /tumblr\.com/i, name: 'Tumblr' }
  ];

  // ─── State ────────────────────────────────────────────────────────────────
  const processedElements = new WeakSet();
  const processedLinks = new WeakSet();
  const activePanels = new Map();
  let serverAvailable = false;

  // ─── Utility Functions ────────────────────────────────────────────────────

  /**
   * Detect file type from URL or extension
   */
  function getFileType(url) {
    try {
      const pathname = new URL(url).pathname.toLowerCase();
      const ext = pathname.split('.').pop().split('?')[0].split('#')[0];
      for (const [category, info] of Object.entries(FILE_TYPES)) {
        if (info.exts.includes(ext)) {
          return { category, ...info, ext };
        }
      }
    } catch (e) { /* invalid URL */ }
    return null;
  }

  /**
   * Get file extension from URL
   */
  function getExtension(url) {
    try {
      const pathname = new URL(url).pathname;
      const parts = pathname.split('.').pop().split('?')[0].split('#')[0];
      return parts.length <= 5 ? parts.toLowerCase() : '';
    } catch (e) {
      return '';
    }
  }

  /**
   * Format bytes to human readable
   */
  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return (bytes / Math.pow(1024, i)).toFixed(1) + ' ' + units[i];
  }

  /**
   * Get current video site name if on one
   */
  function getVideoSite() {
    const href = window.location.href;
    for (const site of VIDEO_SITES) {
      if (site.pattern.test(href)) return site.name;
    }
    return null;
  }

  /**
   * Send download request to STN Pro server
   */
  function sendToSTN(url, format) {
    const params = new URLSearchParams({ url });
    if (format) params.set('format', format);

    return fetch(`${STN_SERVER}/add?${params.toString()}`, {
      method: 'GET'
    }).then(() => {
      showNotification('Download sent to STN Pro!', 'success');
      return true;
    }).catch(() => {
      showNotification('Please open STN Pro software first!', 'error');
      return false;
    });
  }

  /**
   * Show inline notification
   */
  function showNotification(message, type) {
    const existing = document.getElementById('stn-notification');
    if (existing) existing.remove();

    const el = document.createElement('div');
    el.id = 'stn-notification';
    el.className = `stn-notification stn-notification-${type}`;
    el.innerHTML = `
      <span class="stn-notif-icon">${type === 'success' ? '✓' : type === 'error' ? '✗' : 'ℹ'}</span>
      <span class="stn-notif-text">${message}</span>
    `;
    document.body.appendChild(el);

    requestAnimationFrame(() => el.classList.add('stn-notif-show'));
    setTimeout(() => {
      el.classList.remove('stn-notif-show');
      setTimeout(() => el.remove(), 300);
    }, 3000);
  }

  // ─── Floating Download Panel ─────────────────────────────────────────────

  /**
   * Create the floating download panel for a video/media element
   */
  function createFloatingPanel(mediaElement) {
    if (processedElements.has(mediaElement)) return;
    processedElements.add(mediaElement);

    const container = mediaElement.closest('div, figure, article') || mediaElement.parentElement;
    if (!container) return;

    // Ensure container is positioned
    const computedStyle = window.getComputedStyle(container);
    if (computedStyle.position === 'static') {
      container.style.position = 'relative';
    }

    // Detect if this is a video site
    const videoSite = getVideoSite();
    const isVideo = mediaElement.tagName === 'VIDEO' ||
      mediaElement.tagName === 'SOURCE' ||
      (mediaElement.tagName === 'IFRAME' && /video|youtube|vimeo|dailymotion/i.test(mediaElement.src || ''));

    // Create the download button
    const btn = document.createElement('div');
    btn.className = 'stn-dl-btn';
    btn.dataset.stnManaged = 'true';

    // Build button content
    const siteBadge = videoSite ? `<span class="stn-site-badge">${videoSite}</span>` : '';
    btn.innerHTML = `
      <div class="stn-dl-btn-inner">
        <svg class="stn-dl-icon" viewBox="0 0 24 24" width="16" height="16">
          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 14l-4-4h3V8h2v4h3l-4 4z" fill="currentColor"/>
        </svg>
        <span class="stn-dl-text">Download</span>
        ${siteBadge}
      </div>
      <div class="stn-dl-panel" style="display:none;">
        <div class="stn-panel-header">
          <span class="stn-panel-title">STN Downloader</span>
          <button class="stn-panel-close" title="Close">&times;</button>
        </div>
        <div class="stn-panel-body">
          <div class="stn-info-row">
            <span class="stn-info-label">Source:</span>
            <span class="stn-info-value">${videoSite || 'Direct Link'}</span>
          </div>
          <div class="stn-info-row">
            <span class="stn-info-label">Type:</span>
            <span class="stn-info-value">${isVideo ? '🎬 Video' : '📎 Media'}</span>
          </div>
          <div class="stn-info-row">
            <span class="stn-info-label">URL:</span>
            <span class="stn-info-value stn-url-truncate" title="${window.location.href}">${window.location.hostname}</span>
          </div>
          ${videoSite ? `
          <div class="stn-format-section">
            <div class="stn-section-title">Available Formats</div>
            <div class="stn-format-list">
              <div class="stn-format-item" data-format="bestvideo[height<=1080]+bestaudio/best">
                <span class="stn-fmt-icon">🎬</span>
                <span class="stn-fmt-info">
                  <span class="stn-fmt-quality">1080p Full HD</span>
                  <span class="stn-fmt-detail">MP4 / Best Quality</span>
                </span>
                <span class="stn-fmt-badge">HD</span>
              </div>
              <div class="stn-format-item" data-format="bestvideo[height<=720]+bestaudio/best">
                <span class="stn-fmt-icon">🎬</span>
                <span class="stn-fmt-info">
                  <span class="stn-fmt-quality">720p HD</span>
                  <span class="stn-fmt-detail">MP4 / Good Quality</span>
                </span>
                <span class="stn-fmt-badge">HD</span>
              </div>
              <div class="stn-format-item" data-format="bestvideo[height<=480]+bestaudio/best">
                <span class="stn-fmt-icon">🎬</span>
                <span class="stn-fmt-info">
                  <span class="stn-fmt-quality">480p SD</span>
                  <span class="stn-fmt-detail">MP4 / Standard</span>
                </span>
              </div>
              <div class="stn-format-item" data-format="18">
                <span class="stn-fmt-icon">🎬</span>
                <span class="stn-fmt-info">
                  <span class="stn-fmt-quality">360p Low</span>
                  <span class="stn-fmt-detail">MP4 / Small Size</span>
                </span>
              </div>
              <div class="stn-format-item" data-format="bestaudio">
                <span class="stn-fmt-icon">🎵</span>
                <span class="stn-fmt-info">
                  <span class="stn-fmt-quality">Audio Only</span>
                  <span class="stn-fmt-detail">M4A / Highest Quality Audio</span>
                </span>
              </div>
              <div class="stn-format-item" data-format="best">
                <span class="stn-fmt-icon">⚡</span>
                <span class="stn-fmt-info">
                  <span class="stn-fmt-quality">Auto Best</span>
                  <span class="stn-fmt-detail">Automatic best quality</span>
                </span>
                <span class="stn-fmt-badge stn-fmt-badge-default">Default</span>
              </div>
            </div>
          </div>
          ` : `
          <div class="stn-format-section">
            <div class="stn-section-title">Download Options</div>
            <div class="stn-format-list">
              <div class="stn-format-item" data-format="direct">
                <span class="stn-fmt-icon">⬇️</span>
                <span class="stn-fmt-info">
                  <span class="stn-fmt-quality">Download File</span>
                  <span class="stn-fmt-detail">Direct download with multi-segment</span>
                </span>
                <span class="stn-fmt-badge stn-fmt-badge-default">Best</span>
              </div>
            </div>
          </div>
          `}
          <div class="stn-panel-actions">
            <button class="stn-btn stn-btn-primary stn-btn-download-all">
              <svg viewBox="0 0 24 24" width="14" height="14"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" fill="currentColor"/></svg>
              Download Now
            </button>
            <button class="stn-btn stn-btn-secondary stn-btn-copy-url">Copy URL</button>
          </div>
        </div>
      </div>
    `;

    // Position the button
    btn.style.cssText = 'position:absolute; top:8px; left:8px; z-index:2147483647;';

    // Event handlers
    const btnInner = btn.querySelector('.stn-dl-btn-inner');
    const panel = btn.querySelector('.stn-dl-panel');
    const closeBtn = btn.querySelector('.stn-panel-close');

    // Toggle panel on click
    btnInner.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const isVisible = panel.style.display !== 'none';
      panel.style.display = isVisible ? 'none' : 'block';
    });

    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      panel.style.display = 'none';
    });

    // Format item clicks
    btn.querySelectorAll('.stn-format-item').forEach(item => {
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        const format = item.dataset.format;
        const videoUrl = mediaElement.src || window.location.href;
        sendToSTN(videoUrl, format);
        panel.style.display = 'none';
      });
    });

    // Download all button
    const downloadAllBtn = btn.querySelector('.stn-btn-download-all');
    if (downloadAllBtn) {
      downloadAllBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const videoUrl = mediaElement.src || window.location.href;
        sendToSTN(videoUrl, videoSite ? 'best' : 'direct');
        panel.style.display = 'none';
      });
    }

    // Copy URL button
    const copyBtn = btn.querySelector('.stn-btn-copy-url');
    if (copyBtn) {
      copyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const url = mediaElement.src || window.location.href;
        navigator.clipboard.writeText(url).then(() => {
          showNotification('URL copied to clipboard!', 'success');
        });
      });
    }

    // Close panel when clicking outside
    document.addEventListener('click', (e) => {
      if (!btn.contains(e.target)) {
        panel.style.display = 'none';
      }
    });

    container.appendChild(btn);
  }

  // ─── Download Link Enhancement ────────────────────────────────────────────

  /**
   * Enhance download links with STN icons and intercept clicks
   */
  function enhanceDownloadLink(link) {
    if (processedLinks.has(link)) return;

    const href = link.href || link.getAttribute('href') || '';
    if (!href) return;

    const fileType = getFileType(href);
    if (!fileType) return;

    processedLinks.add(link);

    // Add download icon badge
    const badge = document.createElement('span');
    badge.className = 'stn-link-badge';
    badge.innerHTML = `<span class="stn-badge-icon">${fileType.icon}</span>`;
    badge.title = `Download with STN Pro (${fileType.label})`;

    // Style the link
    link.style.position = 'relative';
    link.classList.add('stn-enhanced-link');

    // Insert badge before link text
    if (link.firstChild && link.firstChild.nodeType === 3) {
      // Text node - insert before it
      link.insertBefore(badge, link.firstChild);
    } else {
      link.prepend(badge);
    }

    // Intercept right-click
    link.addEventListener('contextmenu', (e) => {
      // Add "Download with STN Pro" to context menu via background script
    });

    // Add click handler for middle-click or ctrl+click
    link.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.button === 1) {
        e.preventDefault();
        e.stopPropagation();
        sendToSTN(href, 'direct');
      }
    });
  }

  // ─── Page Scanning ────────────────────────────────────────────────────────

  /**
   * Scan the page for video elements and download links
   */
  function scanPage() {
    // 1. Find all video elements
    const videos = document.querySelectorAll('video, audio, iframe[src*="video"], iframe[src*="youtube"], iframe[src*="vimeo"]');
    videos.forEach(el => {
      if (!el.dataset.stnManaged) {
        createFloatingPanel(el);
      }
    });

    // 2. Find all video source elements inside videos
    document.querySelectorAll('video source').forEach(source => {
      const video = source.closest('video');
      if (video && !video.dataset.stnManaged) {
        createFloatingPanel(video);
      }
    });

    // 3. Find all downloadable links
    const allLinks = document.querySelectorAll('a[href]');
    allLinks.forEach(link => {
      if (!link.dataset.stnManaged) {
        enhanceDownloadLink(link);
      }
    });

    // 4. Check for embedded players (YouTube iframes, etc.)
    document.querySelectorAll('iframe').forEach(iframe => {
      const src = iframe.src || iframe.getAttribute('data-src') || '';
      if (/youtube|vimeo|dailymotion|twitch|facebook.*video/i.test(src)) {
        if (!iframe.dataset.stnManaged) {
          createFloatingPanel(iframe);
        }
      }
    });
  }

  // ─── Video Site Specific Detection ────────────────────────────────────────

  /**
   * YouTube-specific: detect video player and add download panel
   */
  function detectYouTubeVideo() {
    if (!/youtube\.com|youtu\.be/i.test(window.location.href)) return;

    // YouTube uses a custom player - find the video element
    const video = document.querySelector('video.html5-main-video, video.video-stream');
    if (video && !video.dataset.stnManaged) {
      createFloatingPanel(video);
    }

    // Also check for the player container
    const player = document.querySelector('#movie_player, #player, .html5-video-player');
    if (player && !player.dataset.stnManaged) {
      player.dataset.stnManaged = 'true';
      // Add a small download indicator near the player
      const indicator = document.createElement('div');
      indicator.className = 'stn-youtube-indicator';
      indicator.innerHTML = `
        <div class="stn-yt-btn" title="Download with STN Pro">
          <svg viewBox="0 0 24 24" width="20" height="20">
            <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" fill="white"/>
          </svg>
          <span>STN</span>
        </div>
      `;

      // Find a good spot to place it
      const controls = player.querySelector('.ytp-chrome-bottom, .ytp-chrome-top');
      if (controls) {
        indicator.style.cssText = 'position:absolute; bottom:50px; right:10px; z-index:9999;';
        controls.style.position = 'relative';
        controls.appendChild(indicator);
      }

      indicator.querySelector('.stn-yt-btn').addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        sendToSTN(window.location.href, 'best');
      });
    }
  }

  // ─── Initialize ───────────────────────────────────────────────────────────

  function init() {
    // Initial scan
    scanPage();

    // YouTube-specific detection
    detectYouTubeVideo();

    // Periodic scan for dynamically loaded content
    setInterval(() => {
      scanPage();
      detectYouTubeVideo();
    }, SCAN_INTERVAL);

    // MutationObserver for SPA navigation and dynamic content
    const observer = new MutationObserver((mutations) => {
      let shouldScan = false;
      for (const mutation of mutations) {
        if (mutation.addedNodes.length > 0) {
          shouldScan = true;
          break;
        }
      }
      if (shouldScan) {
        setTimeout(scanPage, 500);
      }
    });

    observer.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true
    });

    // URL change detection for SPAs
    let lastUrl = window.location.href;
    const urlObserver = new MutationObserver(() => {
      if (window.location.href !== lastUrl) {
        lastUrl = window.location.href;
        processedElements.clear();
        processedLinks.clear();
        setTimeout(() => {
          scanPage();
          detectYouTubeVideo();
        }, 1000);
      }
    });
    urlObserver.observe(document, { subtree: true, childList: true });

    // Check server availability
    checkServer();
  }

  /**
   * Check if STN Pro server is running
   */
  function checkServer() {
    fetch(`${STN_SERVER}/status`, { method: 'GET' })
      .then(() => { serverAvailable = true; })
      .catch(() => { serverAvailable = false; });
    setTimeout(checkServer, 10000);
  }

  // Start when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
