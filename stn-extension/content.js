/**
 * STN Downloader - Professional Content Script v2.1
 * IDM-style auto-detection of ALL downloadable files on ANY website.
 * Detects videos, audio, software, PDFs, ZIPs, ISOs, and more.
 * Shows floating download panel and intercepts download clicks.
 */

(function () {
  'use strict';

  // ─── Configuration ───────────────────────────────────────────────────────
  const STN_SERVER = 'http://localhost:9981';
  const SCAN_INTERVAL = 1500;
  const DEBOUNCE_MS = 300;

  // ALL downloadable file extensions (comprehensive like IDM)
  const FILE_TYPES = {
    video: {
      exts: ['mp4', 'webm', 'mkv', 'avi', 'mov', 'flv', 'wmv', 'm4v', '3gp', 'ts', 'mpg', 'mpeg', 'ogv', 'm2ts', 'vob', 'f4v', 'm3u8', 'mpd'],
      icon: '🎬', color: '#e74c3c', label: 'Video'
    },
    audio: {
      exts: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'wma', 'm4a', 'opus', 'aiff', 'alac', 'amr', 'ac3', 'dts'],
      icon: '🎵', color: '#9b59b6', label: 'Audio'
    },
    document: {
      exts: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'rtf', 'odt', 'ods', 'odp', 'csv', 'epub', 'mobi', 'djvu', 'pages', 'numbers', 'key'],
      icon: '📄', color: '#3498db', label: 'Document'
    },
    archive: {
      exts: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'zst', 'lz', 'lzma', 'cab', 'dmg', 'vhd'],
      icon: '📦', color: '#f39c12', label: 'Archive'
    },
    software: {
      exts: ['exe', 'msi', 'dmg', 'app', 'deb', 'rpm', 'apk', 'snap', 'flatpak', 'AppImage', 'msix', 'appx', 'pkg', 'jar', 'war', 'ipa'],
      icon: '💻', color: '#27ae60', label: 'Software'
    },
    disk: {
      exts: ['iso', 'img', 'bin', 'nrg', 'mdf', 'mds', 'cue', 'tao', 'dao', 'clonex'],
      icon: '💿', color: '#95a5a6', label: 'Disk Image'
    },
    code: {
      exts: ['json', 'xml', 'yaml', 'yml', 'toml', 'sql', 'sh', 'bat', 'log'],
      icon: '📝', color: '#34495e', label: 'Code'
    },
    font: {
      exts: ['ttf', 'otf', 'woff', 'woff2', 'eot'],
      icon: '🔤', color: '#8e44ad', label: 'Font'
    },
    image: {
      exts: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'svg', 'webp', 'ico', 'tiff', 'psd', 'ai', 'eps'],
      icon: '🖼️', color: '#1abc9c', label: 'Image'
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
    { pattern: /niazitv\.pk|niaziplay/i, name: 'NiaziPlay' },
    { pattern: /urduflix\.pk/i, name: 'UrduFlix' },
    { pattern: /hotstar\.com/i, name: 'Hotstar' },
    { pattern: /zee5\.com/i, name: 'ZEE5' },
    { pattern: /crunchyroll\.com/i, name: 'Crunchyroll' },
    { pattern: /plex\.tv/i, name: 'Plex' }
  ];

  // Common download button selectors (IDM-style detection)
  const DOWNLOAD_BUTTON_SELECTORS = [
    'a[download]',
    'a[href*="download"]',
    'a[href*="dl."]',
    'a[href*="/dl/"]',
    'button[onclick*="download"]',
    'button[data-action*="download"]',
    '.download-btn', '.download-button', '.btn-download',
    '.download-link', '.download-file', '.download',
    '[class*="download"]', '[data-download]',
    'a[href$=".zip"]', 'a[href$=".rar"]', 'a[href$=".7z"]',
    'a[href$=".exe"]', 'a[href$=".msi"]', 'a[href$=".dmg"]',
    'a[href$=".pdf"]', 'a[href$=".doc"]', 'a[href$=".docx"]',
    'a[href$=".mp4"]', 'a[href$=".mp3"]', 'a[href$=".iso"]',
    'a[href*="github.com"][href*="releases"]',
    'a[href*="sourceforge.net"][href*="download"]',
    'a[href*="mega.nz"]', 'a[href*="mediafire.com"]',
    'a[href*="drive.google.com"]', 'a[href*="dropbox.com"]'
  ];

  // ─── State ────────────────────────────────────────────────────────────────
  const processedElements = new WeakSet();
  const processedLinks = new WeakSet();
  let serverAvailable = false;
  let lastScanTime = 0;

  // ─── Utility Functions ────────────────────────────────────────────────────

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

  function getExtension(url) {
    try {
      const pathname = new URL(url).pathname;
      const parts = pathname.split('.').pop().split('?')[0].split('#')[0];
      return parts.length <= 5 ? parts.toLowerCase() : '';
    } catch (e) { return ''; }
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return (bytes / Math.pow(1024, i)).toFixed(1) + ' ' + units[i];
  }

  function getVideoSite() {
    const href = window.location.href;
    for (const site of VIDEO_SITES) {
      if (site.pattern.test(href)) return site.name;
    }
    return null;
  }

  function isDownloadableURL(url) {
    const ext = getExtension(url);
    if (ext && Object.values(FILE_TYPES).some(t => t.exts.includes(ext))) return true;
    if (url.includes('.m3u8') || url.includes('.mpd')) return true;
    return false;
  }

  function debounce(fn, ms) {
    let timer;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), ms);
    };
  }

  // ─── Send to STN Pro ─────────────────────────────────────────────────────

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

  // ─── Floating Download Panel (IDM-style) ─────────────────────────────────

  function createFloatingPanel(mediaElement) {
    if (processedElements.has(mediaElement)) return;
    processedElements.add(mediaElement);
    mediaElement.dataset.stnManaged = 'true';

    const container = mediaElement.closest('div, figure, article, section') || mediaElement.parentElement;
    if (!container) return;

    const computedStyle = window.getComputedStyle(container);
    if (computedStyle.position === 'static') {
      container.style.position = 'relative';
    }

    const videoSite = getVideoSite();
    const isVideo = mediaElement.tagName === 'VIDEO' ||
      mediaElement.tagName === 'SOURCE' ||
      (mediaElement.tagName === 'IFRAME' && /video|youtube|vimeo|dailymotion/i.test(mediaElement.src || ''));

    const mediaUrl = mediaElement.src || mediaElement.currentSrc || '';

    const btn = document.createElement('div');
    btn.className = 'stn-dl-btn';
    btn.innerHTML = `
      <div class="stn-dl-btn-inner">
        <svg class="stn-dl-icon" viewBox="0 0 24 24" width="16" height="16">
          <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" fill="currentColor"/>
        </svg>
        <span class="stn-dl-text">STN Download</span>
        ${videoSite ? `<span class="stn-site-badge">${videoSite}</span>` : ''}
      </div>
      <div class="stn-dl-panel" style="display:none;">
        <div class="stn-panel-header">
          <span class="stn-panel-title">STN Downloader Pro</span>
          <button class="stn-panel-close">&times;</button>
        </div>
        <div class="stn-panel-body">
          <div class="stn-info-row">
            <span class="stn-info-label">Source:</span>
            <span class="stn-info-value">${videoSite || window.location.hostname}</span>
          </div>
          <div class="stn-info-row">
            <span class="stn-info-label">Type:</span>
            <span class="stn-info-value">${isVideo ? '🎬 Video' : '📎 Media'}</span>
          </div>
          ${mediaUrl ? `<div class="stn-info-row">
            <span class="stn-info-label">URL:</span>
            <span class="stn-info-value stn-url-truncate" title="${mediaUrl}">${mediaUrl.substring(0, 50)}...</span>
          </div>` : ''}
          <div class="stn-format-section">
            <div class="stn-section-title">${videoSite ? 'Quality Selection' : 'Download'}</div>
            <div class="stn-format-list">
              ${videoSite ? `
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
              ` : `
                <div class="stn-format-item" data-format="direct">
                  <span class="stn-fmt-icon">⬇️</span>
                  <span class="stn-fmt-info">
                    <span class="stn-fmt-quality">Download File</span>
                    <span class="stn-fmt-detail">Multi-segment download</span>
                  </span>
                  <span class="stn-fmt-badge stn-fmt-badge-default">Best</span>
                </div>
              `}
            </div>
          </div>
          <div class="stn-panel-actions">
            <button class="stn-btn stn-btn-primary stn-btn-download">
              <svg viewBox="0 0 24 24" width="14" height="14"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" fill="currentColor"/></svg>
              Download Now
            </button>
            <button class="stn-btn stn-btn-secondary stn-btn-copy">Copy URL</button>
          </div>
        </div>
      </div>
    `;

    btn.style.cssText = 'position:absolute; top:8px; left:8px; z-index:2147483647;';

    const btnInner = btn.querySelector('.stn-dl-btn-inner');
    const panel = btn.querySelector('.stn-dl-panel');
    const closeBtn = btn.querySelector('.stn-panel-close');

    btnInner.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    });

    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      panel.style.display = 'none';
    });

    btn.querySelectorAll('.stn-format-item').forEach(item => {
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        sendToSTN(mediaUrl || window.location.href, item.dataset.format);
        panel.style.display = 'none';
      });
    });

    btn.querySelector('.stn-btn-download').addEventListener('click', (e) => {
      e.stopPropagation();
      sendToSTN(mediaUrl || window.location.href, videoSite ? 'best' : 'direct');
      panel.style.display = 'none';
    });

    btn.querySelector('.stn-btn-copy').addEventListener('click', (e) => {
      e.stopPropagation();
      navigator.clipboard.writeText(mediaUrl || window.location.href).then(() => {
        showNotification('URL copied!', 'success');
      });
    });

    document.addEventListener('click', (e) => {
      if (!btn.contains(e.target)) panel.style.display = 'none';
    });

    container.appendChild(btn);
  }

  // ─── Download Link Enhancement ────────────────────────────────────────────

  function enhanceDownloadLink(link) {
    if (processedLinks.has(link)) return;

    const href = link.href || link.getAttribute('href') || '';
    if (!href) return;

    const fileType = getFileType(href);
    if (!fileType) return;

    processedLinks.add(link);
    link.dataset.stnManaged = 'true';

    // Add download icon badge
    const badge = document.createElement('span');
    badge.className = 'stn-link-badge';
    badge.innerHTML = `<span class="stn-badge-icon">${fileType.icon}</span>`;
    badge.title = `Download with STN Pro (${fileType.label})`;

    link.style.position = 'relative';
    link.classList.add('stn-enhanced-link');

    if (link.firstChild && link.firstChild.nodeType === 3) {
      link.insertBefore(badge, link.firstChild);
    } else {
      link.prepend(badge);
    }

    // Hover tooltip
    const tooltip = document.createElement('div');
    tooltip.className = 'stn-hover-tooltip';
    tooltip.innerHTML = `
      <div class="stn-tooltip-header">
        <span class="stn-tooltip-icon">${fileType.icon}</span>
        <span class="stn-tooltip-title">${fileType.label} File Detected</span>
      </div>
      <div class="stn-tooltip-actions">
        <button class="stn-tooltip-btn stn-tooltip-download">⬇ Download with STN</button>
        <button class="stn-tooltip-btn stn-tooltip-copy">📋 Copy URL</button>
      </div>
    `;
    tooltip.style.display = 'none';

    link.appendChild(tooltip);

    link.addEventListener('mouseenter', () => {
      tooltip.style.display = 'block';
    });

    link.addEventListener('mouseleave', () => {
      setTimeout(() => { tooltip.style.display = 'none'; }, 200);
    });

    tooltip.querySelector('.stn-tooltip-download').addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      sendToSTN(href, 'direct');
      tooltip.style.display = 'none';
    });

    tooltip.querySelector('.stn-tooltip-copy').addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      navigator.clipboard.writeText(href).then(() => {
        showNotification('URL copied!', 'success');
      });
      tooltip.style.display = 'none';
    });

    // Intercept left click to send to STN
    link.addEventListener('click', (e) => {
      if (!e.ctrlKey && !e.metaKey && e.button === 0) {
        // Only intercept if user hasn't explicitly chosen to open in new tab
        // Let normal navigation happen for regular clicks
      }
    }, { capture: false });
  }

  // ─── Detect Download Buttons on Page ─────────────────────────────────────

  function detectDownloadButtons() {
    DOWNLOAD_BUTTON_SELECTORS.forEach(selector => {
      try {
        document.querySelectorAll(selector).forEach(el => {
          if (el.dataset.stnDetected) return;
          el.dataset.stnDetected = 'true';

          // Check if this element has a download URL
          const href = el.href || el.getAttribute('href') || el.getAttribute('data-url') || '';
          if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;

          // Add STN indicator
          const indicator = document.createElement('span');
          indicator.className = 'stn-download-indicator';
          indicator.innerHTML = '⬇️';
          indicator.title = 'STN Downloader can download this';
          indicator.style.cssText = 'margin-left:4px;font-size:12px;cursor:pointer;';

          indicator.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            sendToSTN(href, 'direct');
          });

          el.appendChild(indicator);
        });
      } catch (e) { /* selector error */ }
    });
  }

  // ─── M3U8/Stream Detection ──────────────────────────────────────────────

  function detectStreamSources() {
    // Check for m3u8/mpd in page source
    const pageText = document.documentElement.innerHTML;

    // Find m3u8 URLs
    const m3u8Regex = /(?:https?:)?\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*/gi;
    const m3u8Matches = pageText.match(m3u8Regex);

    if (m3u8Matches) {
      m3u8Matches.forEach(url => {
        if (!document.querySelector(`[data-stn-stream="${url}"]`)) {
          // Found a stream source
          const marker = document.createElement('meta');
          marker.name = 'stn-stream-detected';
          marker.content = url;
          document.head.appendChild(marker);
        }
      });
    }
  }

  // ─── Page Scanning ────────────────────────────────────────────────────────

  const scanPage = debounce(() => {
    const now = Date.now();
    if (now - lastScanTime < SCAN_INTERVAL) return;
    lastScanTime = now;

    // 1. Find all video/audio elements
    document.querySelectorAll('video, audio').forEach(el => {
      if (!el.dataset.stnManaged) createFloatingPanel(el);
    });

    // 2. Find video source elements
    document.querySelectorAll('video source, audio source').forEach(source => {
      const media = source.closest('video, audio');
      if (media && !media.dataset.stnManaged) createFloatingPanel(media);
    });

    // 3. Find embedded players
    document.querySelectorAll('iframe').forEach(iframe => {
      const src = iframe.src || iframe.getAttribute('data-src') || '';
      if (/youtube|vimeo|dailymotion|twitch|facebook.*video|niazitv|urduflix/i.test(src)) {
        if (!iframe.dataset.stnManaged) createFloatingPanel(iframe);
      }
    });

    // 4. Enhance all download links
    document.querySelectorAll('a[href]').forEach(link => {
      if (!link.dataset.stnManaged) enhanceDownloadLink(link);
    });

    // 5. Detect download buttons
    detectDownloadButtons();

    // 6. Detect stream sources
    detectStreamSources();
  }, DEBOUNCE_MS);

  // ─── YouTube-Specific Detection ──────────────────────────────────────────

  function detectYouTubeVideo() {
    if (!/youtube\.com|youtu\.be/i.test(window.location.href)) return;

    const video = document.querySelector('video.html5-main-video, video.video-stream');
    if (video && !video.dataset.stnManaged) createFloatingPanel(video);

    const player = document.querySelector('#movie_player, #player, .html5-video-player');
    if (player && !player.dataset.stnManaged) {
      player.dataset.stnManaged = 'true';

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
    scanPage();
    detectYouTubeVideo();

    setInterval(() => {
      scanPage();
      detectYouTubeVideo();
    }, SCAN_INTERVAL);

    // MutationObserver for dynamic content
    const observer = new MutationObserver((mutations) => {
      let shouldScan = false;
      for (const mutation of mutations) {
        if (mutation.addedNodes.length > 0) {
          shouldScan = true;
          break;
        }
      }
      if (shouldScan) setTimeout(scanPage, 500);
    });

    observer.observe(document.body || document.documentElement, {
      childList: true, subtree: true
    });

    // URL change detection for SPAs
    let lastUrl = window.location.href;
    const urlObserver = new MutationObserver(() => {
      if (window.location.href !== lastUrl) {
        lastUrl = window.location.href;
        processedElements.clear();
        processedLinks.clear();
        setTimeout(scanPage, 1000);
      }
    });
    urlObserver.observe(document, { subtree: true, childList: true });

    // Check server
    checkServer();
  }

  function checkServer() {
    fetch(`${STN_SERVER}/status`, { method: 'GET' })
      .then(() => { serverAvailable = true; })
      .catch(() => { serverAvailable = false; });
    setTimeout(checkServer, 10000);
  }

  // Listen for messages from background script
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === 'DETECT_MEDIA') {
      const videos = document.querySelectorAll('video, audio');
      const sources = [];
      videos.forEach(v => {
        if (v.src) sources.push(v.src);
        v.querySelectorAll('source').forEach(s => {
          if (s.src) sources.push(s.src);
        });
      });
      sendResponse({ sources });
    }
    return true;
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
