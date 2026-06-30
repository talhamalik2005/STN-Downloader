/**
 * STN Downloader - Popup Script
 * Handles the extension popup UI and communication with STN Pro.
 */

const STN_SERVER = 'http://localhost:9981';

// ─── DOM Elements ──────────────────────────────────────────────────────
const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const sendCurrentPage = document.getElementById('sendCurrentPage');
const urlInput = document.getElementById('urlInput');
const sendUrlBtn = document.getElementById('sendUrlBtn');
const interceptToggle = document.getElementById('interceptToggle');
const autoSendToggle = document.getElementById('autoSendToggle');
const notification = document.getElementById('notification');

// ─── Initialize ────────────────────────────────────────────────────────
function init() {
  checkServer();
  loadSettings();
  setupEventListeners();
}

// ─── Server Health Check ───────────────────────────────────────────────
function checkServer() {
  fetch(`${STN_SERVER}/status`)
    .then(res => {
      if (res.ok) {
        setConnected(true);
      } else {
        setConnected(false);
      }
    })
    .catch(() => {
      setConnected(false);
    });
}

function setConnected(connected) {
  if (connected) {
    statusDot.className = 'status-dot connected';
    statusText.textContent = 'STN Pro Connected';
  } else {
    statusDot.className = 'status-dot disconnected';
    statusText.textContent = 'STN Pro Disconnected';
  }
}

// ─── Settings ──────────────────────────────────────────────────────────
function loadSettings() {
  chrome.storage.local.get(['stn_intercept_enabled', 'stn_auto_send'], (result) => {
    interceptToggle.checked = result.stn_intercept_enabled !== false;
    autoSendToggle.checked = result.stn_auto_send !== false;
  });
}

// ─── Event Listeners ───────────────────────────────────────────────────
function setupEventListeners() {
  // Send current page
  sendCurrentPage.addEventListener('click', () => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        sendToSTN(tabs[0].url, tabs[0].title);
      }
    });
  });

  // Send URL from input
  sendUrlBtn.addEventListener('click', () => {
    const url = urlInput.value.trim();
    if (!url) {
      showNotification('Please enter a URL', 'error');
      return;
    }
    sendToSTN(url);
    urlInput.value = '';
  });

  urlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      sendUrlBtn.click();
    }
  });

  // Toggles
  interceptToggle.addEventListener('change', () => {
    chrome.storage.local.set({ stn_intercept_enabled: interceptToggle.checked });
    chrome.runtime.sendMessage({
      type: 'UPDATE_SETTINGS',
      interceptEnabled: interceptToggle.checked
    });
  });

  autoSendToggle.addEventListener('change', () => {
    chrome.storage.local.set({ stn_auto_send: autoSendToggle.checked });
    chrome.runtime.sendMessage({
      type: 'UPDATE_SETTINGS',
      autoSendEnabled: autoSendToggle.checked
    });
  });
}

// ─── Send URL to STN Pro ──────────────────────────────────────────────
function sendToSTN(url, title) {
  const params = new URLSearchParams({ url });
  fetch(`${STN_SERVER}/add?${params.toString()}`)
    .then(res => {
      if (res.ok) {
        showNotification('Download sent to STN Pro!', 'success');
        // Update badge briefly
        chrome.runtime.sendMessage({ type: 'DOWNLOAD_URL', url });
      } else {
        showNotification('Server returned an error', 'error');
      }
    })
    .catch(() => {
      showNotification('Please open STN Pro software first!', 'error');
    });
}

// ─── Notifications ─────────────────────────────────────────────────────
function showNotification(message, type) {
  notification.textContent = message;
  notification.className = `notification ${type} show`;
  setTimeout(() => {
    notification.classList.remove('show');
  }, 2500);
}

// ─── Start ─────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', init);
