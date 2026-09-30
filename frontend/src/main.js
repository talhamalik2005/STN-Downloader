import './style.css';
import './app.css';
import { EventsOn } from '../wailsjs/runtime/runtime';
import { DownloadFile, GetDownloads, PauseDownload, DeleteDownload, GetPlaylistInfo, DownloadPlaylist } from '../wailsjs/go/main/App';

// ═══════════════════════════════════════════════════════════════════════════
// STN Downloader Pro - Professional Main UI
// ═══════════════════════════════════════════════════════════════════════════

// ─── State ────────────────────────────────────────────────────────────────
let selectedRow = null;
let selectedFormatId = 'best';
let activeDropdown = null;
let downloadCounter = 0;
let urlToRowId = {};  // Maps URL → latest active row ID for event routing

// Analysis page state
let analysisVisible = false;
let analysisHistory = [];       // [{time, speed}]
let analysisTopSpeed = 0;
let analysisStartTime = 0;
let analysisTotalBytes = 0;
let analysisCurrentSpeed = 0;
let analysisActiveUrl = '';

// Playlist state
let playlistUrlToRowId = {};    // Maps playlist URL → row ID
let playlistVideos = {};        // Maps playlist URL → [{title, url, status}]

// ─── File Type Icons ──────────────────────────────────────────────────────
const FILE_ICONS = {
  video: '🎬', audio: '🎵', document: '📄', archive: '📦',
  software: '💻', image: '🖼️', default: '📎'
};

function getFileIcon(name) {
  if (!name) return FILE_ICONS.default;
  const ext = name.split('.').pop().toLowerCase();
  if (['mp4','webm','mkv','avi','mov','flv','wmv','m4v','3gp','m3u8','mpd','ts','m4s'].includes(ext)) return FILE_ICONS.video;
  if (['mp3','wav','flac','aac','ogg','wma','m4a'].includes(ext)) return FILE_ICONS.audio;
  if (['pdf','doc','docx','xls','xlsx','ppt','pptx','txt','csv','epub'].includes(ext)) return FILE_ICONS.document;
  if (['zip','rar','7z','tar','gz','bz2','xz','iso','img','dmg'].includes(ext)) return FILE_ICONS.archive;
  if (['exe','msi','deb','rpm','apk','app','AppImage'].includes(ext)) return FILE_ICONS.software;
  if (['jpg','jpeg','png','gif','bmp','svg','webp','ico','tiff'].includes(ext)) return FILE_ICONS.image;
  return FILE_ICONS.default;
}

// ─── Build UI ─────────────────────────────────────────────────────────────
document.querySelector('#app').innerHTML = `
<div class="window-container">
    <!-- Menu Bar with Dropdowns -->
    <div class="menu-bar" id="menuBar">
        <div class="menu-item-wrap" data-menu="tasks">
            <span class="menu-trigger">Tasks</span>
            <div class="dropdown-menu">
                <div class="dropdown-item" onclick="startDownload()">➕ New Download</div>
                <div class="dropdown-item" onclick="startDownload()">📋 Add URL from Clipboard</div>
                <div class="dropdown-sep"></div>
                <div class="dropdown-item" onclick="pauseDownload()">⏸️ Pause All</div>
                <div class="dropdown-item" onclick="resumeDownload()">▶️ Resume All</div>
                <div class="dropdown-sep"></div>
                <div class="dropdown-item" onclick="showAnalysis()">📊 Speed Analysis</div>
            </div>
        </div>
        <div class="menu-item-wrap" data-menu="file">
            <span class="menu-trigger">File</span>
            <div class="dropdown-menu">
                <div class="dropdown-item" onclick="startDownload()">➕ Add URL</div>
                <div class="dropdown-sep"></div>
                <div class="dropdown-item" onclick="exportList()">📤 Export List</div>
                <div class="dropdown-item" onclick="openDownloadFolder()">📂 Open Download Folder</div>
            </div>
        </div>
        <div class="menu-item-wrap" data-menu="downloads">
            <span class="menu-trigger">Downloads</span>
            <div class="dropdown-menu">
                <div class="dropdown-item" onclick="resumeDownload()">▶️ Resume</div>
                <div class="dropdown-item" onclick="pauseDownload()">⏸️ Pause</div>
                <div class="dropdown-item" onclick="stopDownload()">⏹️ Stop</div>
                <div class="dropdown-sep"></div>
                <div class="dropdown-item" onclick="deleteDownload()">🗑️ Remove</div>
                <div class="dropdown-sep"></div>
                <div class="dropdown-item" onclick="clearCompleted()">🧹 Clear Completed</div>
            </div>
        </div>
        <div class="menu-item-wrap" data-menu="view">
            <span class="menu-trigger">View</span>
            <div class="dropdown-menu">
                <div class="dropdown-item" onclick="filterCategory('all', null)">📋 All Downloads</div>
                <div class="dropdown-item" onclick="filterCategory('downloading', null)">⬇️ Downloading</div>
                <div class="dropdown-item" onclick="filterCategory('completed', null)">✅ Completed</div>
                <div class="dropdown-item" onclick="filterCategory('paused', null)">⏸️ Paused</div>
                <div class="dropdown-sep"></div>
                <div class="dropdown-item" onclick="filterCategory('video', null)">🎬 Videos</div>
                <div class="dropdown-item" onclick="filterCategory('audio', null)">🎵 Music</div>
                <div class="dropdown-item" onclick="filterCategory('document', null)">📄 Documents</div>
                <div class="dropdown-item" onclick="filterCategory('software', null)">💻 Programs</div>
            </div>
        </div>
        <div class="menu-item-wrap" data-menu="help">
            <span class="menu-trigger">Help</span>
            <div class="dropdown-menu">
                <div class="dropdown-item" onclick="showAbout()">ℹ️ About STN Downloader</div>
                <div class="dropdown-sep"></div>
                <div class="dropdown-item" onclick="showAlert('Keyboard Shortcuts', 'Ctrl+U: New Download\\nF5: Resume\\nF6: Pause\\nDelete: Remove')">⌨️ Keyboard Shortcuts</div>
            </div>
        </div>
    </div>

    <!-- Toolbar -->
    <div class="main-toolbar">
        <div class="tool-item" onclick="startDownload()" title="Add URL (Ctrl+U)">
            <svg viewBox="0 0 24 24" fill="#28a745"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>
            <span>Add URL</span>
        </div>
        <div class="tool-sep"></div>
        <div class="tool-item" onclick="resumeDownload()" title="Resume (F5)">
            <svg viewBox="0 0 24 24" fill="#0078d4"><path d="M8 5v14l11-7z"/></svg>
            <span>Resume</span>
        </div>
        <div class="tool-item" onclick="pauseDownload()" title="Pause (F6)">
            <svg viewBox="0 0 24 24" fill="#fd7e14"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
            <span>Pause</span>
        </div>
        <div class="tool-item" onclick="stopDownload()" title="Stop">
            <svg viewBox="0 0 24 24" fill="#dc3545"><path d="M6 6h12v12H6z"/></svg>
            <span>Stop</span>
        </div>
        <div class="tool-sep"></div>
        <div class="tool-item" onclick="deleteDownload()" title="Remove">
            <svg viewBox="0 0 24 24" fill="#6c757d"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
            <span>Remove</span>
        </div>
        <div class="tool-sep"></div>
        <div class="tool-item" onclick="showAnalysis()" title="Speed Analysis" id="analysisBtn">
            <svg viewBox="0 0 24 24" fill="#0078d4"><path d="M3.5 18.49l6-6.01 4 4L22 6.92l-1.41-1.41-7.09 7.97-4-4L2 16.99z"/></svg>
            <span>Analysis</span>
        </div>
    </div>

    <!-- URL Input Bar -->
    <div class="url-input-bar">
        <label>Address:</label>
        <input type="text" id="urlBarInput" placeholder="Paste URL here and press Enter or click Add..." />
        <button onclick="submitUrlBar()">Add</button>
    </div>

    <!-- Content Area -->
    <div class="content-wrapper" id="contentWrapper">
        <!-- Main View (Download List) -->
        <div id="mainView" class="view-active">
            <!-- Sidebar -->
            <div class="sidebar-tree">
                <div class="sidebar-header">Categories</div>
                <div class="tree-item active" onclick="filterCategory('all', this)">
                    <span class="tree-icon">📋</span>All Downloads<span class="tree-count" id="countAll">0</span>
                </div>
                <div class="tree-item" onclick="filterCategory('downloading', this)">
                    <span class="tree-icon">⬇️</span>Downloading<span class="tree-count" id="countDownloading">0</span>
                </div>
                <div class="tree-item" onclick="filterCategory('completed', this)">
                    <span class="tree-icon">✅</span>Completed<span class="tree-count" id="countCompleted">0</span>
                </div>
                <div class="tree-item" onclick="filterCategory('paused', this)">
                    <span class="tree-icon">⏸️</span>Paused<span class="tree-count" id="countPaused">0</span>
                </div>
                <div class="sidebar-header">File Types</div>
                <div class="tree-item" onclick="filterCategory('video', this)">
                    <span class="tree-icon">🎬</span>Videos<span class="tree-count" id="countVideo">0</span>
                </div>
                <div class="tree-item" onclick="filterCategory('audio', this)">
                    <span class="tree-icon">🎵</span>Music<span class="tree-count" id="countAudio">0</span>
                </div>
                <div class="tree-item" onclick="filterCategory('document', this)">
                    <span class="tree-icon">📄</span>Documents<span class="tree-count" id="countDocument">0</span>
                </div>
                <div class="tree-item" onclick="filterCategory('software', this)">
                    <span class="tree-icon">💻</span>Programs<span class="tree-count" id="countSoftware">0</span>
                </div>
            </div>

            <!-- Table -->
            <div class="table-container">
                <div class="download-header">
                    <div></div>
                    <div>File Name</div>
                    <div style="text-align:right">Size</div>
                    <div style="text-align:center">Speed</div>
                    <div>Progress</div>
                    <div style="text-align:center">Status</div>
                    <div style="text-align:center">ETA</div>
                </div>
                <div class="download-list" id="downloadList">
                    <div class="empty-state">
                        <div class="empty-state-icon">📥</div>
                        <div class="empty-state-text">No downloads yet</div>
                        <div class="empty-state-hint">Click "Add URL" or paste a link to start downloading</div>
                    </div>
                </div>
            </div>
        </div>

        <!-- Analysis Page (hidden by default) -->
        <div id="analysisView" class="view-hidden">
            <div class="analysis-page">
                <div class="analysis-page-header">
                    <div class="analysis-page-title">
                        <span class="analysis-back-btn" onclick="hideAnalysis()">← Back</span>
                        <span>📊 Download Analysis</span>
                    </div>
                    <div class="analysis-page-subtitle" id="analysisFileName">No active download</div>
                </div>

                <div class="analysis-stats-grid">
                    <div class="analysis-stat-card">
                        <div class="analysis-stat-icon">⚡</div>
                        <div class="analysis-stat-value" id="apCurrentSpeed">0 KB/s</div>
                        <div class="analysis-stat-label">Current Speed</div>
                    </div>
                    <div class="analysis-stat-card">
                        <div class="analysis-stat-icon">🚀</div>
                        <div class="analysis-stat-value" id="apTopSpeed">0 KB/s</div>
                        <div class="analysis-stat-label">Top Speed</div>
                    </div>
                    <div class="analysis-stat-card">
                        <div class="analysis-stat-icon">📦</div>
                        <div class="analysis-stat-value" id="apDownloaded">0 MB</div>
                        <div class="analysis-stat-label">Downloaded</div>
                    </div>
                    <div class="analysis-stat-card">
                        <div class="analysis-stat-icon">⏱️</div>
                        <div class="analysis-stat-value" id="apElapsedTime">0s</div>
                        <div class="analysis-stat-label">Elapsed Time</div>
                    </div>
                    <div class="analysis-stat-card">
                        <div class="analysis-stat-icon">📊</div>
                        <div class="analysis-stat-value" id="apProgress">0%</div>
                        <div class="analysis-stat-label">Progress</div>
                    </div>
                    <div class="analysis-stat-card">
                        <div class="analysis-stat-icon">⏳</div>
                        <div class="analysis-stat-value" id="apETA">--</div>
                        <div class="analysis-stat-label">ETA</div>
                    </div>
                </div>

                <div class="analysis-graph-container">
                    <div class="analysis-graph-header">Speed Over Time</div>
                    <canvas id="speedGraph" width="800" height="280"></canvas>
                </div>
            </div>
        </div>
    </div>

    <!-- Status Bar -->
    <div class="status-bar">
        <div class="status-left">
            <div class="status-indicator">
                <div class="status-dot" id="serverDot"></div>
                <span id="serverStatus">Checking...</span>
            </div>
            <span id="downloadCount">0 downloads</span>
        </div>
        <div class="status-right">
            <span id="globalSpeed">0 KB/s</span>
            <span id="queueInfo">Queue: 0</span>
        </div>
    </div>

    <!-- Sidebar Toggle (Mobile) -->
    <button class="sidebar-toggle" id="sidebarToggle" onclick="toggleSidebar()">☰</button>
    <div class="sidebar-overlay" id="sidebarOverlay" onclick="toggleSidebar()"></div>

    <!-- Modals -->
    <div id="addUrlModal" class="modal-overlay" style="display:none;">
        <div class="modal-box" style="width:500px;">
            <div class="modal-header">
                <span class="modal-header-icon">🔗</span>Add New Download
            </div>
            <div class="modal-body">
                <p>Paste the address of the file you want to download:</p>
                <input type="text" id="customUrlInput" placeholder="https://example.com/file.zip" />
            </div>
            <div class="modal-footer">
                <button class="modal-btn" onclick="closeAddUrlModal()">Cancel</button>
                <button class="modal-btn btn-confirm" onclick="submitNewUrl()">Add Download</button>
            </div>
        </div>
    </div>

    <div id="qualityModal" class="modal-overlay" style="display:none;">
        <div class="modal-box" style="width:480px;">
            <div class="modal-header">
                <span class="modal-header-icon">🎬</span>Select Video Quality
            </div>
            <div class="modal-body">
                <div id="formatList" class="format-list"></div>
            </div>
            <div class="modal-footer">
                <button class="modal-btn" onclick="closeQualityModal()">Cancel</button>
                <button class="modal-btn btn-confirm" id="startFinalDownload">Download Now</button>
            </div>
        </div>
    </div>

    <div id="playlistModal" class="modal-overlay" style="display:none;">
        <div class="modal-box" style="width:560px;">
            <div class="modal-header">
                <span class="modal-header-icon">📋</span>YouTube Playlist Detected
            </div>
            <div class="modal-body">
                <div id="playlistInfo" class="playlist-info"></div>
                <div id="playlistVideoList" class="playlist-video-list"></div>
                <div id="playlistOverallProgress" class="playlist-overall-progress" style="display:none;">
                    <div class="progress-label">
                        <span id="playlistProgressLabel">0 / 0 videos</span>
                        <span id="playlistProgressPercent">0%</span>
                    </div>
                    <div class="progress-bg">
                        <div class="progress-fill" id="playlistProgressFill" style="width:0%"></div>
                    </div>
                </div>
            </div>
            <div class="modal-footer">
                <button class="modal-btn" onclick="closePlaylistModal()">Cancel</button>
                <button class="modal-btn btn-confirm" id="startPlaylistDownload">Download All</button>
            </div>
        </div>
    </div>

    <div id="customModal" class="modal-overlay" style="display:none;">
        <div class="modal-box">
            <div class="modal-header" id="modalHeader">
                <span class="modal-header-icon">ℹ️</span>Message
            </div>
            <div class="modal-body" id="modalBody"></div>
            <div class="modal-footer">
                <button class="modal-btn" onclick="closeModal()">Cancel</button>
                <button class="modal-btn btn-danger" id="confirmDeleteBtn" style="display:none;">Delete</button>
                <button class="modal-btn btn-confirm" id="confirmOkBtn">OK</button>
            </div>
        </div>
    </div>

    <div class="toast-container" id="toastContainer"></div>
</div>
`;

// ═══════════════════════════════════════════════════════════════════════════
// Helper Functions
// ═══════════════════════════════════════════════════════════════════════════

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return (bytes / Math.pow(1024, i)).toFixed(1) + ' ' + units[i];
}

function formatETA(seconds) {
  if (!seconds || seconds <= 0 || !isFinite(seconds)) return '--';
  if (seconds < 60) return Math.round(seconds) + 's';
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return mins + 'm ' + secs + 's';
}

function formatTime(seconds) {
  if (!seconds || seconds <= 0) return '0s';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.round(seconds % 60);
  if (h > 0) return h + 'h ' + m + 'm ' + s + 's';
  if (m > 0) return m + 'm ' + s + 's';
  return s + 's';
}

function formatSpeed(bytesPerSec) {
  if (!bytesPerSec || bytesPerSec <= 0) return '0 KB/s';
  if (bytesPerSec > 1024 * 1024) return (bytesPerSec / (1024 * 1024)).toFixed(2) + ' MB/s';
  if (bytesPerSec > 1024) return (bytesPerSec / 1024).toFixed(2) + ' KB/s';
  return Math.round(bytesPerSec) + ' B/s';
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `<span>${type === 'success' ? '✓' : type === 'error' ? '✗' : 'ℹ'}</span><span>${message}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

// ═══════════════════════════════════════════════════════════════════════════
// Dropdown Menu System
// ═══════════════════════════════════════════════════════════════════════════

document.querySelectorAll('.menu-trigger').forEach(trigger => {
  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    const wrap = trigger.parentElement;
    const menu = wrap.querySelector('.dropdown-menu');
    const isOpen = menu.classList.contains('show');

    // Close all menus
    document.querySelectorAll('.dropdown-menu').forEach(m => m.classList.remove('show'));
    document.querySelectorAll('.menu-trigger').forEach(t => t.classList.remove('active'));

    if (!isOpen) {
      menu.classList.add('show');
      trigger.classList.add('active');
      activeDropdown = menu;
    } else {
      activeDropdown = null;
    }
  });

  trigger.addEventListener('mouseenter', () => {
    if (activeDropdown) {
      document.querySelectorAll('.dropdown-menu').forEach(m => m.classList.remove('show'));
      document.querySelectorAll('.menu-trigger').forEach(t => t.classList.remove('active'));
      const menu = trigger.parentElement.querySelector('.dropdown-menu');
      menu.classList.add('show');
      trigger.classList.add('active');
      activeDropdown = menu;
    }
  });
});

// Close menus when clicking outside
document.addEventListener('click', () => {
  document.querySelectorAll('.dropdown-menu').forEach(m => m.classList.remove('show'));
  document.querySelectorAll('.menu-trigger').forEach(t => t.classList.remove('active'));
  activeDropdown = null;
});

// ═══════════════════════════════════════════════════════════════════════════
// Count Updates
// ═══════════════════════════════════════════════════════════════════════════

function updateCounts() {
  const items = document.querySelectorAll('.download-item');
  let all = 0, downloading = 0, completed = 0, paused = 0;
  let video = 0, audio = 0, document_count = 0, software = 0;

  items.forEach(item => {
    if (item.style.display === 'none') return;
    all++;
    const status = item.querySelector('.file-status')?.innerText || '';
    const name = item.getAttribute('data-name') || '';

    if (status.includes('%') || status === 'Connecting...' || status === 'Starting...') downloading++;
    else if (status === 'Completed') completed++;
    else if (status === 'Paused' || status === 'Stopped') paused++;

    const ext = name.split('.').pop().toLowerCase();
    if (['mp4','webm','mkv','avi','mov','flv','m3u8','mpd'].includes(ext)) video++;
    else if (['mp3','wav','flac','aac','ogg'].includes(ext)) audio++;
    else if (['pdf','doc','docx','xls','xlsx'].includes(ext)) document_count++;
    else if (['exe','msi','dmg','deb','rpm','iso','apk'].includes(ext)) software++;
  });

  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('countAll', all);
  set('countDownloading', downloading);
  set('countCompleted', completed);
  set('countPaused', paused);
  set('countVideo', video);
  set('countAudio', audio);
  set('countDocument', document_count);
  set('countSoftware', software);
  set('downloadCount', all + ' downloads');
  set('queueInfo', 'Queue: ' + downloading);
}

function checkServer() {
  fetch('http://localhost:9981/status', { method: 'GET', mode: 'no-cors' })
    .then(() => {
      document.getElementById('serverDot').classList.remove('disconnected');
      document.getElementById('serverStatus').textContent = 'STN Pro Connected';
    })
    .catch(() => {
      document.getElementById('serverDot').classList.add('disconnected');
      document.getElementById('serverStatus').textContent = 'STN Pro Disconnected';
    });
}

// ═══════════════════════════════════════════════════════════════════════════
// Download Row Management
// ═══════════════════════════════════════════════════════════════════════════

function addListItem(name, url, size, status, progress) {
  const listElement = document.getElementById('downloadList');
  // Use a unique counter for each download to ensure every download gets its own row
  const rowId = 'dl-' + (downloadCounter++);

  const emptyState = listElement.querySelector('.empty-state');
  if (emptyState) emptyState.remove();

  const icon = getFileIcon(name);
  const statusClass = status === 'Completed' ? 'status-completed' :
    status === 'Paused' ? 'status-paused' : 'status-downloading';

  const row = document.createElement('div');
  row.className = 'download-item';
  row.id = rowId;
  row.setAttribute('data-url', url);
  row.setAttribute('data-name', name);
  row.setAttribute('data-downloaded', '0');
  row.setAttribute('data-raw-size', '0');
  row.onclick = function() { window.selectRow(this); };

  row.innerHTML = `
    <div class="file-type-icon">${icon}</div>
    <div class="file-name" title="${name}">${name}</div>
    <div class="file-size">${size}</div>
    <div class="file-speed" id="speed-${rowId}">0 KB/s</div>
    <div class="progress-cell">
      <div class="progress-bg"><div class="progress-fill" style="width:${progress}"></div></div>
      <div class="progress-percent">${progress}</div>
    </div>
    <div class="file-status ${statusClass}">${status}</div>
    <div class="file-eta" id="eta-${rowId}">--</div>
  `;

  listElement.prepend(row);
  updateCounts();
  return rowId;
}

// ─── Row Selection ────────────────────────────────────────────────────────
window.selectRow = function(element) {
  document.querySelectorAll('.download-item').forEach(el => el.classList.remove('selected-row'));
  selectedRow = element;
  selectedRow.classList.add('selected-row');
};

// ═══════════════════════════════════════════════════════════════════════════
// Modal Functions
// ═══════════════════════════════════════════════════════════════════════════

window.showAlert = function(title, message) {
  document.getElementById('modalHeader').innerHTML = `<span class="modal-header-icon">ℹ️</span>${title}`;
  document.getElementById('modalBody').innerText = message;
  document.getElementById('confirmDeleteBtn').style.display = 'none';
  document.getElementById('confirmOkBtn').style.display = 'inline-block';
  document.getElementById('customModal').style.display = 'flex';
};

window.closeModal = function() {
  document.getElementById('customModal').style.display = 'none';
};

window.startDownload = function() {
  const modal = document.getElementById('addUrlModal');
  const input = document.getElementById('customUrlInput');
  input.value = '';
  modal.style.display = 'flex';
  setTimeout(() => input.focus(), 100);
};

window.closeAddUrlModal = function() {
  document.getElementById('addUrlModal').style.display = 'none';
};

window.closeQualityModal = function() {
  document.getElementById('qualityModal').style.display = 'none';
};

window.closePlaylistModal = function() {
  document.getElementById('playlistModal').style.display = 'none';
};

window.showAbout = function() {
  showAlert('About STN Downloader', 'STN Downloader Pro v2.0\\n\\nProfessional download manager with IDM-style multi-segment downloading.\\n\\nSupports: YouTube, Vimeo, Facebook, Instagram, TikTok, and direct file downloads.');
};

window.exportList = function() {
  showToast('Export feature — coming soon!', 'info');
};

window.openDownloadFolder = function() {
  showToast('Download folder: ~/Downloads', 'info');
};

window.clearCompleted = function() {
  document.querySelectorAll('.download-item').forEach(item => {
    if (item.querySelector('.file-status')?.innerText === 'Completed') {
      item.remove();
    }
  });
  updateCounts();
  showToast('Completed downloads cleared', 'success');
};

// ═══════════════════════════════════════════════════════════════════════════
// Sidebar Toggle (Mobile)
// ═══════════════════════════════════════════════════════════════════════════

let sidebarOpen = false;

window.toggleSidebar = function() {
  sidebarOpen = !sidebarOpen;
  const sidebar = document.querySelector('.sidebar-tree');
  const overlay = document.getElementById('sidebarOverlay');
  const toggle = document.getElementById('sidebarToggle');

  if (sidebarOpen) {
    sidebar.classList.add('open');
    overlay.classList.add('visible');
    toggle.textContent = '✕';
  } else {
    sidebar.classList.remove('open');
    overlay.classList.remove('visible');
    toggle.textContent = '☰';
  }
};

// Close sidebar when a filter is selected on mobile
const origFilterCategory = window.filterCategory;
window.filterCategory = function(category, element) {
  origFilterCategory(category, element);
  // Close sidebar on mobile after selection
  if (window.innerWidth <= 700 && sidebarOpen) {
    window.toggleSidebar();
  }
};

// Close sidebar on window resize (if going back to desktop)
window.addEventListener('resize', () => {
  if (window.innerWidth > 700 && sidebarOpen) {
    window.toggleSidebar();
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// Analysis Page (Full Page with Speed Graph)
// ═══════════════════════════════════════════════════════════════════════════

window.showAnalysis = function() {
  analysisVisible = true;
  document.getElementById('mainView').className = 'view-hidden';
  document.getElementById('analysisView').className = 'view-active';
  document.getElementById('analysisBtn').style.background = '#e3f2fd';
  drawSpeedGraph();
};

window.hideAnalysis = function() {
  analysisVisible = false;
  document.getElementById('mainView').className = 'view-active';
  document.getElementById('analysisView').className = 'view-hidden';
  document.getElementById('analysisBtn').style.background = '';
};

function drawSpeedGraph() {
  const canvas = document.getElementById('speedGraph');
  if (!canvas) return;

  // Make canvas resolution match its CSS size for sharp rendering
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = rect.width * dpr;
  canvas.height = 280 * dpr;

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const W = rect.width;
  const H = 280;

  // Background
  ctx.fillStyle = '#1a1a2e';
  ctx.fillRect(0, 0, W, H);

  // Grid
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  for (let y = 0; y < H; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  for (let x = 0; x < W; x += 60) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }

  if (analysisHistory.length < 2) {
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.font = '14px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Waiting for download data...', W / 2, H / 2);
    ctx.fillText('Paste a URL and start a download to see the speed graph', W / 2, H / 2 + 22);
    return;
  }

  // Find max speed for scaling
  let maxSpeed = 1;
  analysisHistory.forEach(h => { if (h.speed > maxSpeed) maxSpeed = h.speed; });
  maxSpeed *= 1.2; // 20% headroom

  const padding = { left: 70, right: 20, top: 20, bottom: 30 };
  const gW = W - padding.left - padding.right;
  const gH = H - padding.top - padding.bottom;

  // Y-axis labels
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.font = '10px Cascadia Code, monospace';
  ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) {
    const y = padding.top + gH - (i / 4) * gH;
    const val = (maxSpeed * i / 4);
    ctx.fillText(formatSpeed(val), padding.left - 8, y + 4);
  }

  // X-axis time labels
  ctx.fillStyle = 'rgba(255,255,255,0.3)';
  ctx.textAlign = 'center';
  const totalPoints = analysisHistory.length;
  const timeSpan = analysisHistory[totalPoints - 1].time - analysisHistory[0].time;
  const labelCount = Math.min(6, totalPoints);
  for (let i = 0; i < labelCount; i++) {
    const idx = Math.floor((i / (labelCount - 1)) * (totalPoints - 1));
    const x = padding.left + (idx / (totalPoints - 1)) * gW;
    const elapsed = (analysisHistory[idx].time - analysisHistory[0].time) / 1000;
    ctx.fillText(formatTime(elapsed), x, H - 8);
  }

  // Fill area gradient
  const fillGradient = ctx.createLinearGradient(0, padding.top, 0, padding.top + gH);
  fillGradient.addColorStop(0, 'rgba(0, 120, 212, 0.35)');
  fillGradient.addColorStop(0.5, 'rgba(0, 120, 212, 0.12)');
  fillGradient.addColorStop(1, 'rgba(0, 120, 212, 0.0)');

  // Fill area
  ctx.beginPath();
  ctx.moveTo(padding.left, padding.top + gH);
  analysisHistory.forEach((h, i) => {
    const x = padding.left + (i / (analysisHistory.length - 1)) * gW;
    const y = padding.top + gH - (h.speed / maxSpeed) * gH;
    ctx.lineTo(x, y);
  });
  ctx.lineTo(padding.left + gW, padding.top + gH);
  ctx.closePath();
  ctx.fillStyle = fillGradient;
  ctx.fill();

  // Speed line
  ctx.beginPath();
  analysisHistory.forEach((h, i) => {
    const x = padding.left + (i / (analysisHistory.length - 1)) * gW;
    const y = padding.top + gH - (h.speed / maxSpeed) * gH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = '#0078d4';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Current point (glowing)
  if (analysisHistory.length > 0) {
    const last = analysisHistory[analysisHistory.length - 1];
    const x = padding.left + gW;
    const y = padding.top + gH - (last.speed / maxSpeed) * gH;

    // Glow
    ctx.beginPath();
    ctx.arc(x, y, 8, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 120, 212, 0.2)';
    ctx.fill();

    // Dot
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#0078d4';
    ctx.fill();
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Top speed marker line
  if (analysisTopSpeed > 0) {
    const topY = padding.top + gH - (analysisTopSpeed / maxSpeed) * gH;
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.moveTo(padding.left, topY);
    ctx.lineTo(padding.left + gW, topY);
    ctx.strokeStyle = 'rgba(255, 193, 7, 0.6)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);

    // Peak label with background
    const peakText = 'Peak: ' + formatSpeed(analysisTopSpeed);
    ctx.font = '10px Segoe UI, sans-serif';
    const tw = ctx.measureText(peakText).width;
    ctx.fillStyle = 'rgba(255, 193, 7, 0.15)';
    ctx.roundRect(padding.left + 2, topY - 18, tw + 10, 16, 3);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 193, 7, 0.8)';
    ctx.textAlign = 'left';
    ctx.fillText(peakText, padding.left + 7, topY - 6);
  }
}

function updateAnalysisPage() {
  if (!analysisVisible) return;

  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };

  set('apCurrentSpeed', formatSpeed(analysisCurrentSpeed));
  set('apTopSpeed', formatSpeed(analysisTopSpeed));
  set('apDownloaded', formatBytes(analysisTotalBytes));

  if (analysisStartTime > 0) {
    const elapsed = (Date.now() - analysisStartTime) / 1000;
    set('apElapsedTime', formatTime(elapsed));

    // Find active row for progress
    const analysisRowId = urlToRowId[analysisActiveUrl] || null;
    const activeRow = (analysisRowId ? document.getElementById(analysisRowId) : null) || selectedRow;
    if (activeRow) {
      const totalSize = parseFloat(activeRow.getAttribute('data-raw-size')) || 0;
      const downloaded = parseFloat(activeRow.getAttribute('data-downloaded')) || 0;
      if (totalSize > 0 && totalSize !== 100) {
        const pct = Math.min((downloaded / totalSize) * 100, 100);
        set('apProgress', Math.round(pct) + '%');
        if (analysisCurrentSpeed > 0) {
          const remaining = (totalSize - downloaded) / analysisCurrentSpeed;
          set('apETA', formatETA(remaining));
        } else {
          set('apETA', '--');
        }
      } else {
        // YouTube / stream mode — show percentage as progress
        set('apProgress', Math.round(downloaded) + '%');
        set('apETA', '--');
      }
    }
  }

  drawSpeedGraph();
}

// ═══════════════════════════════════════════════════════════════════════════
// URL Bar & Modal Submit
// ═══════════════════════════════════════════════════════════════════════════

document.getElementById('urlBarInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitUrlBar();
});

window.submitUrlBar = function() {
  const input = document.getElementById('urlBarInput');
  const url = input.value.trim();
  if (!url) { showToast('Please enter a URL', 'warning'); return; }
  input.value = '';
  processUrl(url);
};

window.submitNewUrl = function() {
  const url = document.getElementById('customUrlInput').value.trim();
  if (!url) { showToast('Please paste a URL first', 'warning'); return; }
  closeAddUrlModal();
  processUrl(url);
};

function processUrl(url) {
  if (!url || !url.startsWith('http')) {
    showToast('Invalid URL — must start with http:// or https://', 'error');
    return;
  }

  // Check if this URL is already downloading (active)
  const activeRowId = urlToRowId[url];
  if (activeRowId) {
    const existingRow = document.getElementById(activeRowId);
    if (existingRow) {
      const status = existingRow.querySelector('.file-status')?.innerText || '';
      if (status.includes('%') || status === 'Connecting...' || status === 'Starting...') {
        showToast('This file is already downloading', 'warning');
        return;
      }
    }
  }

  // Check if this is a YouTube playlist
  const isPlaylist = /youtube\.com\/playlist|list=|youtube\.com.*list=/i.test(url);
  if (isPlaylist) {
    showToast('Detected YouTube playlist. Fetching playlist info...', 'info');
    showPlaylistModal(url);
    return;
  }

  // Detect known video sites
  const isVideo = /youtube\.com|youtu\.be|vimeo\.com|dailymotion\.com|facebook\.com|fb\.watch|instagram\.com|twitter\.com|x\.com|tiktok\.com|twitch\.tv|reddit\.com|bilibili\.com|soundcloud\.com|niazitv\.pk|niaziplay|urduflix\.pk|hotstar\.com|zee5\.com|crunchyroll\.com|funimation\.com|plex\.tv|streamable\.com|streamtape\.com|rumble\.com|odysee\.com|aparat\.com|9gag\.com|imgur\.com|drive\.google\.com|dropbox\.com|mega\.nz|mediafire\.com/i.test(url);

  // Detect streaming URLs (m3u8, mpd, mp4 direct links, etc.)
  const isStream = /\.m3u8|\.mpd|\.mp4|\.webm|\.mkv|\.m4s|\.ts\/|\.flv|\/index\.m3u8|\/master\.m3u8|manifest\.mpd|playlist\.m3u8/i.test(url);

  if (isVideo || isStream) {
    // For m3u8/streaming URLs, try to get formats from yt-dlp
    if (isVideo || isStream) {
      showToast('Fetching video formats...', 'info');
      window.go.main.App.GetVideoFormats(url).then(formats => {
        if (!formats || formats.length === 0) {
          // If no formats, just download directly with best quality
          triggerDownload(url, 'best');
          return;
        }
        const listDiv = document.getElementById('formatList');
        listDiv.innerHTML = '';
        formats.forEach((f, i) => {
          const badgeClass = f.quality.includes('1080') || f.quality.includes('720') ? 'fmt-badge-hd' :
            f.quality.includes('Audio') ? 'fmt-badge-audio' : 'fmt-badge-auto';
          const badgeText = f.quality.includes('1080') || f.quality.includes('720') ? 'HD' :
            f.quality.includes('Audio') ? 'AUDIO' : 'AUTO';
          listDiv.innerHTML += `
            <div class="format-option ${i === 0 ? 'selected' : ''}" onclick="selectFormat('${f.id}', this)">
              <input type="radio" name="vFormat" id="rad-${f.id}" value="${f.id}" ${i === 0 ? 'checked' : ''}>
              <span class="fmt-icon">${f.quality.includes('Audio') ? '🎵' : '🎬'}</span>
              <span class="fmt-info">
                <span class="fmt-quality">${f.quality}</span>
                <span class="fmt-detail">.${f.ext} format</span>
              </span>
              <span class="fmt-badge ${badgeClass}">${badgeText}</span>
            </div>`;
        });
        if (formats.length > 0) selectedFormatId = formats[0].id;
        document.getElementById('qualityModal').style.display = 'flex';
        document.getElementById('startFinalDownload').onclick = () => triggerDownload(url, selectedFormatId);
      }).catch(err => {
        console.error('Format fetch error:', err);
        // Fallback: download directly
        triggerDownload(url, 'best');
      });
    }
  } else {
    // Direct download — any file type (zip, iso, software, etc.)
    triggerDownload(url, 'best');
  }
}

// ─── Playlist Modal ──────────────────────────────────────────────────────

let currentPlaylistUrl = '';

async function showPlaylistModal(url) {
  currentPlaylistUrl = url;
  const modal = document.getElementById('playlistModal');
  const infoDiv = document.getElementById('playlistInfo');
  const listDiv = document.getElementById('playlistVideoList');
  const progressDiv = document.getElementById('playlistOverallProgress');

  infoDiv.innerHTML = '<p>⏳ Fetching playlist information...</p>';
  listDiv.innerHTML = '';
  progressDiv.style.display = 'none';
  document.getElementById('startPlaylistDownload').style.display = 'none';

  modal.style.display = 'flex';

  try {
    const videos = await window.go.main.App.GetPlaylistInfo(url);

    if (!videos || videos.length === 0) {
      infoDiv.innerHTML = '<p>❌ No videos found in this playlist.</p>';
      return;
    }

    // Store videos for later use
    playlistVideos[url] = videos.map(v => ({ ...v, status: 'pending' }));

    infoDiv.innerHTML = `
      <p><strong>📋 Playlist:</strong> ${videos.length} videos found</p>
      <p>Click "Download All" to start downloading all videos in sequence.</p>
    `;

    let html = '';
    videos.forEach((v, i) => {
      html += `
        <div class="playlist-video-item" id="plv-${i}">
          <span class="playlist-video-index">${i + 1}</span>
          <span class="playlist-video-title">${v.title || 'Unknown Title'}</span>
          <span class="playlist-video-status pl-status-pending" id="plv-status-${i}">Pending</span>
        </div>`;
    });
    listDiv.innerHTML = html;

    document.getElementById('startPlaylistDownload').style.display = 'inline-block';
    document.getElementById('startPlaylistDownload').onclick = () => startPlaylistDownload(url, videos);
  } catch (err) {
    console.error('Playlist fetch error:', err);
    infoDiv.innerHTML = `<p>❌ Error: ${err}</p>`;
  }
}

async function startPlaylistDownload(url, videos) {
  const progressDiv = document.getElementById('playlistOverallProgress');
  const startBtn = document.getElementById('startPlaylistDownload');

  progressDiv.style.display = 'block';
  startBtn.style.display = 'none';

  // Add playlist row to download list
  const rowId = addListItem(
    `Playlist (${videos.length} videos)`,
    url,
    'Playlist',
    'Downloading...',
    '0%'
  );
  playlistUrlToRowId[url] = rowId;

  // Mark the row as playlist type
  const row = document.getElementById(rowId);
  if (row) row.classList.add('playlist-item');

  showToast(`Starting playlist download: ${videos.length} videos`, 'info');

  // Start the playlist download in background
  DownloadPlaylist(url, 'best').then(res => {
    if (res && res.startsWith && res.startsWith('Error')) {
      showToast(res, 'error');
      if (row) {
        row.querySelector('.file-status').innerText = 'Error';
        row.querySelector('.file-status').className = 'file-status status-error';
      }
    } else {
      showToast(res || 'Playlist download completed', 'success');
      if (row) {
        row.querySelector('.file-status').innerText = 'Completed';
        row.querySelector('.file-status').className = 'file-status status-completed';
        const fill = row.querySelector('.progress-fill');
        if (fill) fill.style.width = '100%';
      }
    }
  }).catch(err => {
    console.error('Playlist download error:', err);
    showToast('Playlist error: ' + err, 'error');
    if (row) {
      row.querySelector('.file-status').innerText = 'Error';
      row.querySelector('.file-status').className = 'file-status status-error';
    }
  });
}

window.selectFormat = function(id, element) {
  selectedFormatId = id;
  document.querySelectorAll('.format-option').forEach(el => el.classList.remove('selected'));
  if (element) element.classList.add('selected');
  const rad = document.getElementById('rad-' + id);
  if (rad) rad.checked = true;
};

// ═══════════════════════════════════════════════════════════════════════════
// Core Download Functions
// ═══════════════════════════════════════════════════════════════════════════

window.triggerDownload = function(url, format, existingRowId) {
  closeQualityModal();

  let rowId, row;
  if (existingRowId) {
    // Resume: reuse existing row
    rowId = existingRowId;
    row = document.getElementById(rowId);
    if (row) {
      row.querySelector('.file-status').innerText = 'Starting...';
      row.querySelector('.file-status').className = 'file-status status-downloading';
      const fill = row.querySelector('.progress-fill');
      if (fill) { fill.classList.remove('paused', 'error'); fill.style.width = '0%'; }
    }
  } else {
    // New download: create a new row
    rowId = addListItem('Connecting...', url, '--', 'Starting...', '0%');
    row = document.getElementById(rowId);
    if (row) {
      const fill = row.querySelector('.progress-fill');
      if (fill) { fill.classList.remove('paused', 'error'); fill.style.width = '0%'; }
      row.querySelector('.file-status').innerText = 'Starting...';
      row.querySelector('.file-status').className = 'file-status status-downloading';
    }
  }

  // Map URL to this row for event routing (latest download for this URL wins)
  urlToRowId[url] = rowId;

  // Reset analysis for new download
  analysisHistory = [];
  analysisTopSpeed = 0;
  analysisStartTime = Date.now();
  analysisTotalBytes = 0;
  analysisActiveUrl = url;
  const nameEl = row ? row.querySelector('.file-name') : null;
  const apFileName = document.getElementById('analysisFileName');
  if (apFileName) apFileName.textContent = nameEl ? nameEl.innerText : 'New Download';

  DownloadFile(url, format).then(res => {
    if (res && res.startsWith && res.startsWith('Error')) {
      if (row) {
        row.querySelector('.file-status').innerText = 'Error';
        row.querySelector('.file-status').className = 'file-status status-error';
        const fill = row.querySelector('.progress-fill');
        if (fill) fill.classList.add('error');
      }
      showToast(res, 'error');
      showAlert('Download Error', res);
    }
  }).catch(err => {
    console.error('Backend error:', err);
    showToast('Connection error: ' + err, 'error');
    showAlert('Download Error', 'Connection error: ' + err);
  });

  setTimeout(() => {
    const r = document.getElementById(rowId);
    if (r && r.querySelector('.file-status').innerText === 'Starting...') {
      r.querySelector('.file-status').innerText = 'Connecting...';
    }
  }, 1500);
};

window.pauseDownload = function() {
  if (!selectedRow) { showToast('Select a download first', 'warning'); return; }
  const url = selectedRow.getAttribute('data-url');
  PauseDownload(url);
  selectedRow.querySelector('.file-status').innerText = 'Paused';
  selectedRow.querySelector('.file-status').className = 'file-status status-paused';
  const fill = selectedRow.querySelector('.progress-fill');
  if (fill) fill.classList.add('paused');
  updateCounts();
  showToast('Download paused', 'info');
};

window.resumeDownload = function() {
  if (!selectedRow) { showToast('Select a download first', 'warning'); return; }
  const url = selectedRow.getAttribute('data-url');
  analysisStartTime = Date.now();
  analysisHistory = [];
  analysisTopSpeed = 0;
  triggerDownload(url, 'best', selectedRow.id);
  showToast('Resuming download...', 'info');
};

window.stopDownload = function() {
  if (!selectedRow) { showToast('Select a download first', 'warning'); return; }
  const url = selectedRow.getAttribute('data-url');
  PauseDownload(url);
  selectedRow.querySelector('.file-status').innerText = 'Stopped';
  selectedRow.querySelector('.file-status').className = 'file-status status-error';
  showToast('Download stopped', 'info');
};

window.deleteDownload = function() {
  if (!selectedRow) { showToast('Select a download first', 'warning'); return; }
  const url = selectedRow.getAttribute('data-url');
  const fileName = selectedRow.getAttribute('data-name');

  document.getElementById('modalHeader').innerHTML = '<span class="modal-header-icon">⚠️</span>Confirm Deletion';
  document.getElementById('modalBody').innerText = `Delete "${fileName}"?`;
  document.getElementById('confirmDeleteBtn').style.display = 'inline-block';
  document.getElementById('confirmOkBtn').style.display = 'none';
  document.getElementById('customModal').style.display = 'flex';

  document.getElementById('confirmDeleteBtn').onclick = () => {
    DeleteDownload(url, fileName).then(() => {
      selectedRow.remove();
      // Clean up URL mapping if this was the active row for this URL
      if (urlToRowId[url] === selectedRow.id) {
        delete urlToRowId[url];
      }
      selectedRow = null;
      closeModal();
      updateCounts();
      showToast('Download removed', 'success');
    });
  };
};

// ═══════════════════════════════════════════════════════════════════════════
// Category Filter
// ═══════════════════════════════════════════════════════════════════════════

window.filterCategory = function(category, element) {
  if (element) {
    document.querySelectorAll('.tree-item').forEach(el => el.classList.remove('active'));
    element.classList.add('active');
  }

  const items = document.querySelectorAll('.download-item');
  items.forEach(item => {
    const status = item.querySelector('.file-status')?.innerText || '';
    const name = item.getAttribute('data-name') || '';
    const ext = name.split('.').pop().toLowerCase();

    let show = false;
    switch (category) {
      case 'all': show = true; break;
      case 'downloading': show = status.includes('%') || status === 'Connecting...' || status === 'Starting...'; break;
      case 'completed': show = status === 'Completed'; break;
      case 'paused': show = status === 'Paused' || status === 'Stopped'; break;
      case 'video': show = ['mp4','webm','mkv','avi','mov','flv','wmv','m3u8','mpd','ts','m4s'].includes(ext); break;
      case 'audio': show = ['mp3','wav','flac','aac','ogg','wma','m4a'].includes(ext); break;
      case 'document': show = ['pdf','doc','docx','xls','xlsx','ppt','pptx','txt','csv','epub'].includes(ext); break;
      case 'software': show = ['exe','msi','dmg','deb','rpm','apk','iso','img','AppImage'].includes(ext); break;
      default: show = true;
    }
    item.style.display = show ? '' : 'none';
  });
};

// ═══════════════════════════════════════════════════════════════════════════
// Load History
// ═══════════════════════════════════════════════════════════════════════════

function loadDownloadHistory() {
  GetDownloads().then(list => {
    if (list && list.length > 0) {
      list.forEach(item => {
        const progress = item.status === 'Completed' ? '100%' : '0%';
        const rowId = addListItem(item.name || 'Unknown File', item.url, item.size || '--', item.status, progress);
        // Register URL mapping for historical downloads (last one wins for events)
        if (rowId) urlToRowId[item.url] = rowId;
      });
    }
    updateCounts();
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// Wails Event Handlers
// ═══════════════════════════════════════════════════════════════════════════

// ─── Extension Link Event ────────────────────────────────────────────────
EventsOn('link_from_extension', (data) => {
  // Handle both old format (string) and new format (object with url and filename)
  let url, filename;
  if (typeof data === 'string') {
    url = data;
    filename = null;
  } else if (data && data.url) {
    url = data.url;
    filename = data.filename || null;
  } else {
    return;
  }

  showToast('New link received from browser extension', 'success');
  processUrl(url);
});

// ─── File Info Event ──────────────────────────────────────────────────────
EventsOn('file_info', (data) => {
  const rowId = urlToRowId[data.url] || null;
  const row = rowId ? document.getElementById(rowId) : null;
  if (row) {
    row.setAttribute('data-raw-size', data.size);
    row.querySelector('.file-name').innerText = data.name || 'Downloading...';
    const sizeDisplay = (data.size === 100) ? 'Stream' : formatBytes(data.size);
    row.querySelector('.file-size').innerText = sizeDisplay;
    const icon = getFileIcon(data.name);
    row.querySelector('.file-type-icon').innerText = icon;

    // Update analysis page filename
    if (data.url === analysisActiveUrl) {
      const apFileName = document.getElementById('analysisFileName');
      if (apFileName) apFileName.textContent = data.name || 'Downloading...';
    }
    updateCounts();
  }
});

// ─── Download Progress Event ──────────────────────────────────────────────
// Backend ALWAYS sends cumulative downloaded bytes (or percentage for YouTube).
// Frontend SETS (not adds) the downloaded value.
let speedMetrics = {};

EventsOn('download_progress', (data) => {
  const rowId = urlToRowId[data.url] || null;
  const row = rowId ? document.getElementById(rowId) : null;
  if (!row) return;

  const speedElem = document.getElementById('speed-' + rowId);
  const etaElem = document.getElementById('eta-' + rowId);
  const totalSize = parseFloat(row.getAttribute('data-raw-size')) || 0;
  let percent = 0;

  if (totalSize === 100) {
    // ─── YouTube/Stream Mode ───
    // Backend sends percentage (0-100) directly
    percent = data.sent;
    row.setAttribute('data-downloaded', percent);

    if (speedElem && data.speed) speedElem.innerText = data.speed;

    // Track speed for analysis
    const speedText = data.speed || '0 KB/s';
    analysisCurrentSpeed = parseSpeedText(speedText);
    if (analysisCurrentSpeed > analysisTopSpeed) analysisTopSpeed = analysisCurrentSpeed;
    analysisHistory.push({ time: Date.now(), speed: analysisCurrentSpeed });
    if (analysisHistory.length > 120) analysisHistory.shift();
  } else {
    // ─── Direct Download Mode ───
    // Backend sends cumulative downloaded bytes — SET, don't add
    const downloadedSoFar = data.sent;
    row.setAttribute('data-downloaded', downloadedSoFar);
    analysisTotalBytes = downloadedSoFar;

    if (totalSize > 0) {
      percent = (downloadedSoFar / totalSize) * 100;
    }

    // Calculate speed from delta
    const now = Date.now();
    if (!speedMetrics[rowId]) speedMetrics[rowId] = { lastTime: now, lastBytes: 0, currentSpeed: 0 };

    const timeDiff = (now - speedMetrics[rowId].lastTime) / 1000;
    if (timeDiff >= 0.5) {
      const bytesDiff = downloadedSoFar - speedMetrics[rowId].lastBytes;
      const speed = bytesDiff / timeDiff;
      speedMetrics[rowId].currentSpeed = speed;
      speedMetrics[rowId].lastTime = now;
      speedMetrics[rowId].lastBytes = downloadedSoFar;

      analysisCurrentSpeed = speed;
      if (speed > analysisTopSpeed) analysisTopSpeed = speed;

      if (speedElem) speedElem.innerText = formatSpeed(speed);

      if (etaElem && totalSize > 0 && speed > 0) {
        const remaining = totalSize - downloadedSoFar;
        etaElem.innerText = formatETA(remaining / speed);
      }

      // Analysis graph data
      analysisHistory.push({ time: now, speed: speed });
      if (analysisHistory.length > 120) analysisHistory.shift();
    }
  }

  // Update progress bar
  percent = Math.min(Math.max(percent, 0), 100);
  const progressFill = row.querySelector('.progress-fill');
  const progressPercent = row.querySelector('.progress-percent');
  if (progressFill) progressFill.style.width = percent + '%';
  if (progressPercent) progressPercent.innerText = Math.round(percent) + '%';

  // Update status
  const statusElem = row.querySelector('.file-status');
  if (percent >= 100) {
    statusElem.innerText = 'Completed';
    statusElem.className = 'file-status status-completed';
    if (speedElem) speedElem.innerText = '0 KB/s';
    if (etaElem) etaElem.innerText = '--';
    const fill = row.querySelector('.progress-fill');
    if (fill) fill.classList.remove('paused', 'error');
    analysisCurrentSpeed = 0;
  } else {
    statusElem.innerText = Math.round(percent) + '%';
    statusElem.className = 'file-status status-downloading';
  }

  updateGlobalSpeed();
  updateAnalysisPage();
  updateCounts();
});

// Parse speed text like "1.5MiB/s" or "500KiB/s" into bytes/sec
function parseSpeedText(text) {
  if (!text || text === 'Calculating...') return 0;
  const match = text.match(/([0-9.]+)\s*(KiB|MiB|GiB|B|KB|MB|GB|kB)\/s/i);
  if (!match) return 0;
  const val = parseFloat(match[1]);
  const unit = match[2].toLowerCase();
  if (unit === 'gib' || unit === 'gb') return val * 1024 * 1024 * 1024;
  if (unit === 'mib' || unit === 'mb') return val * 1024 * 1024;
  if (unit === 'kib' || unit === 'kb' || unit === 'kb') return val * 1024;
  return val;
}

// ─── Pause Event ──────────────────────────────────────────────────────────
EventsOn('download_paused', (url) => {
  const rowId = urlToRowId[url] || null;
  const row = rowId ? document.getElementById(rowId) : null;
  if (row) {
    const fill = row.querySelector('.progress-fill');
    if (fill) fill.classList.add('paused');
    row.querySelector('.file-status').innerText = 'Paused';
    row.querySelector('.file-status').className = 'file-status status-paused';
    updateCounts();
  }
});

// ─── Playlist Events ─────────────────────────────────────────────────────

EventsOn('playlist_started', (data) => {
  console.log('Playlist started:', data);
  showToast(`Playlist started: ${data.total} videos`, 'info');

  // Update playlist modal if open
  const progressDiv = document.getElementById('playlistOverallProgress');
  if (progressDiv) {
    progressDiv.style.display = 'block';
  }
});

EventsOn('playlist_video_progress', (data) => {
  const idx = data.index - 1;

  // Update playlist modal video list
  const statusEl = document.getElementById('plv-status-' + idx);
  if (statusEl) {
    statusEl.textContent = 'Downloading...';
    statusEl.className = 'playlist-video-status pl-status-downloading';
  }

  // Scroll to current video in the list
  const videoItem = document.getElementById('plv-' + idx);
  if (videoItem) {
    videoItem.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // Update overall progress
  const progressLabel = document.getElementById('playlistProgressLabel');
  const progressPercent = document.getElementById('playlistProgressPercent');
  const progressFill = document.getElementById('playlistProgressFill');

  if (progressLabel) progressLabel.textContent = `${idx + 1} / ${data.total} videos`;
  if (progressPercent) progressPercent.textContent = `${Math.round(((idx) / data.total) * 100)}%`;
  if (progressFill) progressFill.style.width = `${((idx) / data.total) * 100}%`;

  // Update playlist row in download list
  const rowId = playlistUrlToRowId[data.playlist_url] || null;
  const row = rowId ? document.getElementById(rowId) : null;
  if (row) {
    row.querySelector('.file-name').innerText = `Playlist (${idx + 1}/${data.total}): ${data.title || 'Unknown'}`;
    const fill = row.querySelector('.progress-fill');
    if (fill) fill.style.width = `${((idx) / data.total) * 100}%`;
    const percent = row.querySelector('.progress-percent');
    if (percent) percent.textContent = `${Math.round(((idx) / data.total) * 100)}%`;
  }
});

EventsOn('playlist_video_completed', (data) => {
  const idx = data.index - 1;

  // Update playlist modal video list
  const statusEl = document.getElementById('plv-status-' + idx);
  if (statusEl) {
    statusEl.textContent = 'Completed';
    statusEl.className = 'playlist-video-status pl-status-completed';
  }

  // Update overall progress
  const progressLabel = document.getElementById('playlistProgressLabel');
  const progressPercent = document.getElementById('playlistProgressPercent');
  const progressFill = document.getElementById('playlistProgressFill');

  if (progressLabel) progressLabel.textContent = `${data.completed} / ${data.total} videos`;
  if (progressPercent) progressPercent.textContent = `${Math.round((data.completed / data.total) * 100)}%`;
  if (progressFill) progressFill.style.width = `${(data.completed / data.total) * 100}%`;

  // Update playlist row in download list
  const rowId = playlistUrlToRowId[data.playlist_url] || null;
  const row = rowId ? document.getElementById(rowId) : null;
  if (row) {
    row.querySelector('.file-name').innerText = `Playlist (${data.completed}/${data.total})`;
    const fill = row.querySelector('.progress-fill');
    if (fill) fill.style.width = `${(data.completed / data.total) * 100}%`;
    const percent = row.querySelector('.progress-percent');
    if (percent) percent.textContent = `${Math.round((data.completed / data.total) * 100)}%`;
  }
});

EventsOn('playlist_video_error', (data) => {
  const idx = data.index - 1;

  // Update playlist modal video list
  const statusEl = document.getElementById('plv-status-' + idx);
  if (statusEl) {
    statusEl.textContent = 'Failed';
    statusEl.className = 'playlist-video-status pl-status-error';
  }

  showToast(`Video failed: ${data.title || 'Unknown'}`, 'error');
});

EventsOn('playlist_completed', (data) => {
  console.log('Playlist completed:', data);
  showToast(`Playlist completed: ${data.completed}/${data.total} videos downloaded`, data.failed > 0 ? 'warning' : 'success');

  // Update playlist modal
  const progressLabel = document.getElementById('playlistProgressLabel');
  const progressPercent = document.getElementById('playlistProgressPercent');
  const progressFill = document.getElementById('playlistProgressFill');

  if (progressLabel) progressLabel.textContent = `${data.completed} / ${data.total} videos completed`;
  if (progressPercent) progressPercent.textContent = `${Math.round((data.completed / data.total) * 100)}%`;
  if (progressFill) progressFill.style.width = '100%';

  // Update playlist row in download list
  const rowId = playlistUrlToRowId[data.url] || null;
  const row = rowId ? document.getElementById(rowId) : null;
  if (row) {
    row.querySelector('.file-name').innerText = `Playlist (${data.completed}/${data.total})`;
    row.querySelector('.file-status').innerText = data.status || 'Completed';
    row.querySelector('.file-status').className = `file-status ${data.failed > 0 ? 'status-paused' : 'status-completed'}`;
    const fill = row.querySelector('.progress-fill');
    if (fill) fill.style.width = '100%';
  }
});

// ─── Global Speed Update ──────────────────────────────────────────────────
function updateGlobalSpeed() {
  let totalSpeedBytes = 0;
  for (const key in speedMetrics) {
    totalSpeedBytes += speedMetrics[key].currentSpeed || 0;
  }

  const speedElem = document.getElementById('globalSpeed');
  if (speedElem) speedElem.innerText = formatSpeed(totalSpeedBytes);
}

// ═══════════════════════════════════════════════════════════════════════════
// Keyboard Shortcuts
// ═══════════════════════════════════════════════════════════════════════════

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key === 'u') { e.preventDefault(); startDownload(); }
  if (e.key === 'F5') { e.preventDefault(); resumeDownload(); }
  if (e.key === 'F6') { e.preventDefault(); window.pauseDownload(); }
  if (e.key === 'Delete') { e.preventDefault(); window.deleteDownload(); }
  if (e.key === 'Escape') {
    closeModal();
    closeAddUrlModal();
    closeQualityModal();
    window.closePlaylistModal();
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// Initialize
// ═══════════════════════════════════════════════════════════════════════════

window.onload = () => {
  loadDownloadHistory();
  checkServer();
  setInterval(checkServer, 15000);
  setInterval(updateGlobalSpeed, 2000);

  // Auto-refresh analysis page every second when visible
  setInterval(() => {
    if (analysisVisible) updateAnalysisPage();
  }, 1000);

  // Auto-detect paste in URL bar and auto-start download
  document.getElementById('urlBarInput').addEventListener('paste', (e) => {
    setTimeout(() => {
      const url = e.target.value.trim();
      if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
        processUrl(url);
        document.getElementById('urlBarInput').value = '';
      }
    }, 100);
  });

  // Also watch for paste anywhere on the page (not in inputs/modals)
  document.addEventListener('paste', (e) => {
    const active = document.activeElement;
    const isInput = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');
    if (isInput) return; // let the input handle its own paste

    const text = (e.clipboardData || window.clipboardData).getData('text');
    if (text && (text.startsWith('http://') || text.startsWith('https://'))) {
      processUrl(text);
    }
  });
};
