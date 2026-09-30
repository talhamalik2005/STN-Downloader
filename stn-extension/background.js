/**
 * STN Downloader - Professional Background Script v2.1
 * IDM-style auto-detection of ALL downloadable files.
 * Intercepts downloads, monitors network requests, manages context menus.
 */

// ─── Configuration ──────────────────────────────────────────────────────────
const STN_SERVER = 'http://localhost:9981';
const INTERCEPT_ENABLED_KEY = 'stn_intercept_enabled';
const AUTO_SEND_KEY = 'stn_auto_send';
const MIN_FILE_SIZE = 100 * 1024; // 100KB minimum to intercept

// ALL downloadable file extensions (IDM-style comprehensive list)
const INTERCEPT_EXTENSIONS = [
  // Video formats
  'mp4', 'webm', 'mkv', 'avi', 'mov', 'flv', 'wmv', 'm4v', '3gp', 'ts', 'mpg', 'mpeg',
  'ogv', 'ogx', 'm2ts', 'vob', 'f4v', 'asf', 'rm', 'rmvb', 'divx', 'm3u8', 'mpd',
  // Audio formats
  'mp3', 'wav', 'flac', 'aac', 'ogg', 'wma', 'm4a', 'opus', 'aiff', 'alac', 'ape',
  'mid', 'midi', 'amr', 'ac3', 'dts', 'ape',
  // Archive formats
  'zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'zst', 'lz', 'lzma', 'cab', 'iso',
  'img', 'bin', 'nrg', 'cue', 'dmg', 'vhd', 'vmdk',
  // Software / Executables
  'exe', 'msi', 'dmg', 'app', 'deb', 'rpm', 'apk', 'snap', 'flatpak', 'AppImage',
  'msix', 'appx', 'pkg', 'war', 'jar', 'gem', 'whl',
  // Documents
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'rtf', 'odt', 'ods',
  'odp', 'csv', 'epub', 'mobi', 'djvu', 'tex', 'md', 'pages', 'numbers', 'key',
  // Code / Dev
  'json', 'xml', 'yaml', 'yml', 'toml', 'log', 'sql', 'sh', 'bat', 'ps1',
  // Disk images
  'iso', 'img', 'bin', 'nrg', 'mdf', 'mds', 'clonex', 'tao', 'dao',
  // Fonts
  'ttf', 'otf', 'woff', 'woff2', 'eot',
  // Other
  'apk', 'ipa', 'xap'
];

// MIME types that should always be intercepted
const INTERCEPT_MIMES = [
  'video/', 'audio/', 'application/pdf', 'application/zip', 'application/x-7z',
  'application/x-rar', 'application/x-tar', 'application/gzip',
  'application/x-msdownload', 'application/x-msi', 'application/x-deb',
  'application/x-rpm', 'application/vnd.android.package-archive',
  'application/x-apple-diskimage', 'application/x-iso9660-image',
  'application/x-cd-image', 'application/x-bittorrent',
  'application/octet-stream', 'application/x-download',
  'application/force-download', 'application/x-ms-shortcut'
];

// Domains that should NOT be intercepted (browser internal, etc.)
const SKIP_DOMAINS = [
  'chrome.google.com', 'addons.mozilla.org', 'microsoftedge.microsoft.com',
  'localhost', '127.0.0.1', 'chrome-extension://'
];

// ─── State ──────────────────────────────────────────────────────────────────
let interceptEnabled = true;
let autoSendEnabled = true;
let activeDownloads = new Map();
let stnServerAvailable = false;
let monitoredRequests = new Map(); // Track pending requests for size info

// ─── Initialize ─────────────────────────────────────────────────────────────

// Load settings
chrome.storage.local.get([INTERCEPT_ENABLED_KEY, AUTO_SEND_KEY], (result) => {
  interceptEnabled = result[INTERCEPT_ENABLED_KEY] !== false;
  autoSendEnabled = result[AUTO_SEND_KEY] !== false;
});

// ─── Context Menus ──────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  // Main menu
  chrome.contextMenus.create({
    id: 'stn-main',
    title: '⬇️ Download with STN Pro',
    contexts: ['link', 'page', 'video', 'audio', 'image', 'selection']
  });

  // Download link
  chrome.contextMenus.create({
    id: 'stn-download-link',
    parentId: 'stn-main',
    title: 'Download this file',
    contexts: ['link']
  });

  // Download page
  chrome.contextMenus.create({
    id: 'stn-download-page',
    parentId: 'stn-main',
    title: 'Download this page',
    contexts: ['page']
  });

  // Download video/audio
  chrome.contextMenus.create({
    id: 'stn-download-video',
    parentId: 'stn-main',
    title: 'Download this video/audio',
    contexts: ['video', 'audio']
  });

  // Download image
  chrome.contextMenus.create({
    id: 'stn-download-image',
    parentId: 'stn-main',
    title: 'Download this image',
    contexts: ['image']
  });

  // Download selected text as URL
  chrome.contextMenus.create({
    id: 'stn-download-selection',
    parentId: 'stn-main',
    title: 'Download selected URL',
    contexts: ['selection']
  });

  // Separator
  chrome.contextMenus.create({
    id: 'stn-separator',
    parentId: 'stn-main',
    type: 'separator',
    contexts: ['link', 'page', 'video', 'audio', 'image', 'selection']
  });

  // Settings
  chrome.contextMenus.create({
    id: 'stn-settings',
    parentId: 'stn-main',
    title: '⚙️ STN Pro Settings',
    contexts: ['link', 'page', 'video', 'audio', 'image', 'selection']
  });

  chrome.contextMenus.create({
    id: 'stn-toggle-intercept',
    parentId: 'stn-settings',
    title: interceptEnabled ? '✓ Auto-intercept: ON' : '✗ Auto-intercept: OFF',
    contexts: ['link', 'page', 'video', 'audio', 'image', 'selection']
  });

  chrome.contextMenus.create({
    id: 'stn-toggle-auto-send',
    parentId: 'stn-settings',
    title: autoSendEnabled ? '✓ Auto-send: ON' : '✗ Auto-send: OFF',
    contexts: ['link', 'page', 'video', 'audio', 'image', 'selection']
  });
});

// Handle context menu clicks
chrome.contextMenus.onClicked.addListener((info, tab) => {
  let url = '';

  switch (info.menuItemId) {
    case 'stn-download-link':
      url = info.linkUrl;
      break;
    case 'stn-download-page':
      url = info.pageUrl;
      break;
    case 'stn-download-video':
    case 'stn-download-image':
      url = info.srcUrl || info.pageUrl;
      break;
    case 'stn-download-selection':
      // Try to use selected text as URL
      if (info.selectionText) {
        const text = info.selectionText.trim();
        if (text.startsWith('http://') || text.startsWith('https://')) {
          url = text;
        }
      }
      break;
    case 'stn-toggle-intercept':
      interceptEnabled = !interceptEnabled;
      chrome.storage.local.set({ [INTERCEPT_ENABLED_KEY]: interceptEnabled });
      updateContextMenu('stn-toggle-intercept', interceptEnabled ? '✓ Auto-intercept: ON' : '✗ Auto-intercept: OFF');
      showNotification(interceptEnabled ? 'Auto-intercept enabled' : 'Auto-intercept disabled');
      return;
    case 'stn-toggle-auto-send':
      autoSendEnabled = !autoSendEnabled;
      chrome.storage.local.set({ [AUTO_SEND_KEY]: autoSendEnabled });
      updateContextMenu('stn-toggle-auto-send', autoSendEnabled ? '✓ Auto-send: ON' : '✗ Auto-send: OFF');
      showNotification(autoSendEnabled ? 'Auto-send enabled' : 'Auto-send disabled');
      return;
  }

  if (url) {
    sendToSTN(url);
  }
});

// ─── Download Interception (IDM-style) ──────────────────────────────────────

// Intercept ALL browser downloads
chrome.downloads.onCreated.addListener((downloadItem) => {
  if (!interceptEnabled) return;
  if (downloadItem.state !== 'in_progress') return;

  // Skip browser internal URLs
  const url = downloadItem.url.toLowerCase();
  if (SKIP_DOMAINS.some(d => url.includes(d))) return;

  // Check if file type should be intercepted
  const interceptResult = shouldInterceptFile(downloadItem);

  if (interceptResult.shouldIntercept) {
    if (autoSendEnabled) {
      // Cancel browser download and send to STN Pro
      chrome.downloads.cancel(downloadItem.id);
      chrome.downloads.erase({ id: downloadItem.id });

      sendToSTN(downloadItem.url, downloadItem.filename);
      showNotification(`Intercepted: ${interceptResult.reason}`, 'success');
    } else {
      // Just track it
      activeDownloads.set(downloadItem.id, downloadItem);
      updateBadge(activeDownloads.size);
    }
  }
});

// Track download progress for badge
chrome.downloads.onChanged.addListener((delta) => {
  if (delta.state) {
    if (delta.state.current === 'complete' || delta.state.current === 'interrupted') {
      activeDownloads.delete(delta.id);
      updateBadge(activeDownloads.size);
    }
  }
});

// ─── Web Request Monitoring ─────────────────────────────────────────────────

// Monitor network requests for large file downloads
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (!interceptEnabled || !autoSendEnabled) return;

    // Only monitor main frame and sub-frame requests
    if (details.type !== 'main_frame' && details.type !== 'sub_frame' &&
        details.type !== 'xmlhttprequest' && details.type !== 'other') {
      return;
    }

    const headers = details.responseHeaders || [];
    let contentType = '';
    let contentLength = 0;
    let contentDisposition = '';

    for (const header of headers) {
      const name = header.name.toLowerCase();
      if (name === 'content-type') contentType = header.value.toLowerCase();
      if (name === 'content-length') contentLength = parseInt(header.value) || 0;
      if (name === 'content-disposition') contentDisposition = header.value.toLowerCase();
    }

    // Check if this looks like a file download
    const url = details.url.toLowerCase();
    const isDownload = contentDisposition.includes('attachment') ||
                       contentDisposition.includes('filename');

    // Check file extension
    const hasDownloadExt = INTERCEPT_EXTENSIONS.some(ext =>
      url.includes(`.${ext}`) || contentDisposition.includes(`.${ext}`)
    );

    // Check MIME type
    const hasDownloadMime = INTERCEPT_MIMES.some(mime => contentType.includes(mime));

    // Intercept if it's a download or matches file type
    if ((isDownload || hasDownloadExt || hasDownloadMime) && contentLength > MIN_FILE_SIZE) {
      // Store for potential interception
      monitoredRequests.set(details.requestId, {
        url: details.url,
        contentLength,
        contentType,
        contentDisposition
      });
    }
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders']
);

// ─── Helper Functions ───────────────────────────────────────────────────────

/**
 * Comprehensive file interception check (IDM-style)
 */
function shouldInterceptFile(downloadItem) {
  const url = downloadItem.url.toLowerCase();
  const filename = (downloadItem.filename || '').toLowerCase();
  const mime = (downloadItem.mime || '').toLowerCase();

  // 1. Check file extension in URL
  for (const ext of INTERCEPT_EXTENSIONS) {
    // Match .ext at end of URL path (before query params)
    const extPattern = new RegExp(`\\.${ext}(\\?|#|$)`);
    if (extPattern.test(url)) {
      return { shouldIntercept: true, reason: `.${ext} file detected` };
    }

    // Match .ext in filename
    if (filename.includes(`.${ext}`)) {
      return { shouldIntercept: true, reason: `.${ext} file detected` };
    }
  }

  // 2. Check MIME type
  if (mime) {
    for (const mimePattern of INTERCEPT_MIMES) {
      if (mime.includes(mimePattern)) {
        return { shouldIntercept: true, reason: `${mimePattern}* MIME type` };
      }
    }
  }

  // 3. Check Content-Disposition header
  if (downloadItem.referrer && url.includes('download')) {
    return { shouldIntercept: true, reason: 'download URL pattern' };
  }

  // 4. Large file heuristic (>10MB with binary MIME)
  if (downloadItem.fileSize > 10 * 1024 * 1024) {
    if (mime.includes('octet-stream') || mime.includes('binary') || !mime.startsWith('text/')) {
      return { shouldIntercept: true, reason: 'large binary file' };
    }
  }

  // 5. Check for common download patterns in URL
  const downloadPatterns = ['/download/', '/dl/', '/files/', '/uploads/', '/media/',
    '/content/', '/assets/', '/attachments/', '/export/'];
  if (downloadPatterns.some(p => url.includes(p))) {
    // Only if it also has a file extension or large size
    if (hasDownloadExt || downloadItem.fileSize > 1024 * 1024) {
      return { shouldIntercept: true, reason: 'download URL pattern' };
    }
  }

  return { shouldIntercept: false };
}

/**
 * Send URL to STN Pro server
 */
function sendToSTN(url, filename) {
  const params = new URLSearchParams({ url });
  if (filename) params.set('filename', filename);

  fetch(`${STN_SERVER}/add?${params.toString()}`, {
    method: 'GET'
  })
    .then(() => {
      setBadgeText('✓');
      setTimeout(() => setBadgeText(''), 2000);
    })
    .catch(() => {
      showNotification('Please open STN Pro software first!', 'error');
    });
}

/**
 * Show Chrome notification
 */
function showNotification(message, type = 'info') {
  chrome.notifications.create({
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title: 'STN Downloader',
    message: message,
    priority: type === 'error' ? 2 : 1
  });
}

/**
 * Update badge count
 */
function updateBadge(count) {
  chrome.action.setBadgeText({ text: count > 0 ? count.toString() : '' });
  chrome.action.setBadgeBackgroundColor({ color: count > 0 ? '#0078d4' : '#666' });
}

/**
 * Set badge text
 */
function setBadgeText(text) {
  chrome.action.setBadgeText({ text });
}

/**
 * Update context menu title
 */
function updateContextMenu(menuId, title) {
  chrome.contextMenus.update(menuId, { title });
}

// ─── Message Handling ───────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'DOWNLOAD_URL') {
    sendToSTN(request.url, request.filename);
    sendResponse({ success: true });
  } else if (request.type === 'CHECK_SERVER') {
    fetch(`${STN_SERVER}/status`, { method: 'GET' })
      .then(() => sendResponse({ available: true }))
      .catch(() => sendResponse({ available: false }));
    return true;
  } else if (request.type === 'GET_SETTINGS') {
    sendResponse({ interceptEnabled, autoSendEnabled });
  } else if (request.type === 'UPDATE_SETTINGS') {
    if (request.interceptEnabled !== undefined) {
      interceptEnabled = request.interceptEnabled;
      chrome.storage.local.set({ [INTERCEPT_ENABLED_KEY]: interceptEnabled });
    }
    if (request.autoSendEnabled !== undefined) {
      autoSendEnabled = request.autoSendEnabled;
      chrome.storage.local.set({ [AUTO_SEND_KEY]: autoSendEnabled });
    }
    sendResponse({ success: true });
  } else if (request.type === 'CONTENT Detected Download') {
    // Content script detected a downloadable resource
    if (autoSendEnabled && request.url) {
      sendToSTN(request.url, request.filename);
    }
    sendResponse({ success: true });
  }
  return true;
});

// ─── Server Health Check ────────────────────────────────────────────────────

function checkServerHealth() {
  fetch(`${STN_SERVER}/status`, { method: 'GET', mode: 'no-cors' })
    .then(() => {
      stnServerAvailable = true;
      chrome.action.setIcon({
        path: {
          16: 'icons/icon16.png',
          32: 'icons/icon32.png',
          48: 'icons/icon48.png',
          128: 'icons/icon128.png'
        }
      });
    })
    .catch(() => {
      stnServerAvailable = false;
    });
}

// Check server every 30 seconds
setInterval(checkServerHealth, 30000);
checkServerHealth();

console.log('STN Downloader v2.1 background script loaded.');
