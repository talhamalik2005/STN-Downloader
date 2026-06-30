/**
 * STN Downloader - Professional Background Script
 * Intercepts browser downloads, manages context menus, and communicates with STN Pro.
 */

// ─── Configuration ──────────────────────────────────────────────────────────
const STN_SERVER = 'http://localhost:9981';
const INTERCEPT_ENABLED_KEY = 'stn_intercept_enabled';
const AUTO_SEND_KEY = 'stn_auto_send';

// File extensions to intercept
const INTERCEPT_EXTENSIONS = [
  // Video
  'mp4', 'webm', 'mkv', 'avi', 'mov', 'flv', 'wmv', 'm4v', '3gp', 'ts', 'mpg', 'mpeg',
  // Audio
  'mp3', 'wav', 'flac', 'aac', 'ogg', 'wma', 'm4a', 'opus',
  // Archives
  'zip', 'rar', '7z', 'tar', 'gz', 'bz2',
  // Software
  'exe', 'msi', 'dmg', 'deb', 'rpm', 'apk',
  // Documents
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  // Images (large only - we check size)
  'iso', 'img', 'bin'
];

// ─── State ──────────────────────────────────────────────────────────────────
let interceptEnabled = true;
let autoSendEnabled = true;
let activeDownloads = new Map();
let stnServerAvailable = false;

// ─── Initialize ─────────────────────────────────────────────────────────────

// Load settings
chrome.storage.local.get([INTERCEPT_ENABLED_KEY, AUTO_SEND_KEY], (result) => {
  interceptEnabled = result[INTERCEPT_ENABLED_KEY] !== false;
  autoSendEnabled = result[AUTO_SEND_KEY] !== false;
});

// ─── Context Menus ──────────────────────────────────────────────────────────

// Create context menu items
chrome.runtime.onInstalled.addListener(() => {
  // Main menu
  chrome.contextMenus.create({
    id: 'stn-main',
    title: '⬇️ Download with STN Pro',
    contexts: ['link', 'page', 'video', 'audio', 'image']
  });

  // Download link submenu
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

  // Download video
  chrome.contextMenus.create({
    id: 'stn-download-video',
    parentId: 'stn-main',
    title: 'Download this video',
    contexts: ['video', 'audio']
  });

  // Download image
  chrome.contextMenus.create({
    id: 'stn-download-image',
    parentId: 'stn-main',
    title: 'Download this image',
    contexts: ['image']
  });

  // Separator
  chrome.contextMenus.create({
    id: 'stn-separator',
    parentId: 'stn-main',
    type: 'separator',
    contexts: ['link', 'page', 'video', 'audio', 'image']
  });

  // Settings submenu
  chrome.contextMenus.create({
    id: 'stn-settings',
    parentId: 'stn-main',
    title: '⚙️ STN Pro Settings',
    contexts: ['link', 'page', 'video', 'audio', 'image']
  });

  // Toggle intercept
  chrome.contextMenus.create({
    id: 'stn-toggle-intercept',
    parentId: 'stn-settings',
    title: interceptEnabled ? '✓ Auto-intercept: ON' : '✗ Auto-intercept: OFF',
    contexts: ['link', 'page', 'video', 'audio', 'image']
  });

  // Toggle auto-send
  chrome.contextMenus.create({
    id: 'stn-toggle-auto-send',
    parentId: 'stn-settings',
    title: autoSendEnabled ? '✓ Auto-send: ON' : '✗ Auto-send: OFF',
    contexts: ['link', 'page', 'video', 'audio', 'image']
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
    case 'stn-settings':
      // Open STN Pro settings (handled by frontend)
      return;
  }

  if (url) {
    sendToSTN(url);
  }
});

// ─── Download Interception ──────────────────────────────────────────────────

// Intercept downloads
chrome.downloads.onCreated.addListener((downloadItem) => {
  if (!interceptEnabled) return;
  if (downloadItem.state === 'in_progress' && !downloadItem.url.includes('localhost')) {
    // Check if file type should be intercepted
    const shouldIntercept = shouldInterceptFile(downloadItem);

    if (shouldIntercept && autoSendEnabled) {
      // Cancel browser download
      chrome.downloads.cancel(downloadItem.id);
      chrome.downloads.erase({ id: downloadItem.id });

      // Send to STN Pro
      sendToSTN(downloadItem.url, downloadItem.filename);
    } else if (shouldIntercept) {
      // Just show notification that download was detected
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

// ─── Helper Functions ───────────────────────────────────────────────────────

/**
 * Check if a file should be intercepted based on extension and size
 */
function shouldInterceptFile(downloadItem) {
  const url = downloadItem.url.toLowerCase();
  const filename = (downloadItem.filename || '').toLowerCase();

  // Check extension
  for (const ext of INTERCEPT_EXTENSIONS) {
    if (url.includes(`.${ext}`) || filename.includes(`.${ext}`)) {
      return true;
    }
  }

  // Check MIME type
  if (downloadItem.mime) {
    const mime = downloadItem.mime.toLowerCase();
    if (mime.startsWith('video/') || mime.startsWith('audio/') ||
        mime === 'application/pdf' || mime.includes('zip') ||
        mime.includes('x-msdownload') || mime.includes('executable')) {
      return true;
    }
  }

  // Check Content-Disposition header (large files)
  if (downloadItem.fileSize > 10 * 1024 * 1024) { // > 10MB
    return true;
  }

  return false;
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
      showNotification(`Download sent to STN Pro`, 'success');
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
  chrome.action.setBadgeText({
    text: count > 0 ? count.toString() : ''
  });
  chrome.action.setBadgeBackgroundColor({
    color: count > 0 ? '#0078d4' : '#666'
  });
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

// Listen for messages from content scripts
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'DOWNLOAD_URL') {
    sendToSTN(request.url, request.filename);
    sendResponse({ success: true });
  } else if (request.type === 'CHECK_SERVER') {
    fetch(`${STN_SERVER}/status`, { method: 'GET' })
      .then(() => sendResponse({ available: true }))
      .catch(() => sendResponse({ available: false }));
    return true; // async response
  } else if (request.type === 'GET_SETTINGS') {
    sendResponse({
      interceptEnabled,
      autoSendEnabled
    });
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
      // Could set a different icon to show disconnected state
    });
}

// Check server every 30 seconds
setInterval(checkServerHealth, 30000);
checkServerHealth();

console.log('STN Downloader background script loaded.');
