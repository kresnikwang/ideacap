// src/renderer/renderer.js - 渲染进程逻辑（全面升级版）
// 通过 window.ideaCapAPI（preload 暴露）与主进程通信

const api = window.ideaCapAPI

// ══════════════════════════════════════════════════════════════════════════════
// 全局状态
// ══════════════════════════════════════════════════════════════════════════════
const state = {
  // 录制状态
  isRecording: false,
  recordingPath: null,
  timerInterval: null,
  elapsedSeconds: 0,

  // 录制模式: 'fullscreen' | 'area' | 'window' | 'pip'
  mode: 'fullscreen',

  // 区域录制
  areaRect: null, // { x, y, width, height }

  // 窗口录制
  selectedWindow: null, // { id, name, thumbnail }
  selectedWindowBounds: null,

  // PIP 摄像头设置
  pipEnabled: false,
  pipConfig: {
    cameraId: '',
    position: 'br',
    size: 160,
    borderWidth: 3,
    borderColor: '#ffffff',
    shadow: true,
  },

  // 音频
  micEnabled: true,
  sysAudioEnabled: false,

  // 转写
  transcript: null,
  segments: [],
  currentTranscribePath: null,

  // 录制文件列表
  recordings: [],
  selectedRecordings: new Set(),

  // 标注工具
  currentTool: 'pen',
  currentColor: '#ff453a',
  annotHistory: [], // 撤销历史（canvas imageData 快照）

  // 剪辑器
  trimVideoPath: null,
  trimDuration: 0,
  trimStart: 0,
  trimEnd: 0,
  isDraggingHandle: null,

  // 分享
  shareFilePath: null,
  shareTarget: null, // 'gdrive' | 'dropbox' | 'onedrive'
}

// ══════════════════════════════════════════════════════════════════════════════
// DOM 引用
// ══════════════════════════════════════════════════════════════════════════════
const $ = id => document.getElementById(id)

// 工具栏
const modeGroup       = $('modeGroup')
const recBtn          = $('recBtn')
const recTimer        = $('recTimer')
const statusPill      = $('statusPill')
const micToggle       = $('micToggle')
const sysToggle       = $('sysToggle')
const qualitySelect   = $('qualitySelect')
const fpsSelect       = $('fpsSelect')
const formatSelect    = $('formatSelect')
const settingsBtn     = $('settingsBtn')
const importBtn       = $('importBtn')
const refreshBtn      = $('refreshBtn')

// 标注工具栏
const annotationBar   = $('annotationBar')
const colorPickerBtn  = $('colorPickerBtn')
const colorInput      = $('colorInput')
const undoBtn         = $('undoBtn')
const clearAnnotBtn   = $('clearAnnotBtn')

// 侧边栏导航
const sidebarTranscribeBtn = $('sidebarTranscribeBtn')
const sidebarSummaryBtn    = $('sidebarSummaryBtn')

// 录制文件列表
const recordingsPanel = $('recordingsPanel')
const recordingsInfo  = $('recordingsInfo')
const selectAllBtn    = $('selectAllBtn')
const transcribeSelectedBtn = $('transcribeSelectedBtn')
const batchBar        = $('batchBar')
const batchCount      = $('batchCount')
const batchExportBtn  = $('batchExportBtn')
const batchDeleteBtn  = $('batchDeleteBtn')
const recordingCountBadge = $('recordingCountBadge')

// 转写面板
const transcriptBody  = $('transcriptBody')
const transcriptSegCount = $('transcriptSegCount')
const exportSrtBtn    = $('exportSrtBtn')
const exportSubtitleBtn = $('exportSubtitleBtn')

// 纪要面板
const summaryBody     = $('summaryBody')
const copySummaryBtn  = $('copySummaryBtn')
const genSummaryBtn   = $('genSummaryBtn')

// 底部状态栏
const statusMsg       = $('statusMsg')
const saveDirLabel    = $('saveDirLabel')

// PIP 弹窗
const pipModal        = $('pipModal')
const pipCameraSelect = $('pipCameraSelect')
const pipSizeRange    = $('pipSizeRange')
const pipSizeLabel    = $('pipSizeLabel')
const pipBorderRange  = $('pipBorderRange')
const pipBorderLabel  = $('pipBorderLabel')
const pipBorderColor  = $('pipBorderColor')
const pipShadowToggle = $('pipShadowToggle')
const pipCancelBtn    = $('pipCancelBtn')
const pipConfirmBtn   = $('pipConfirmBtn')

// 窗口选择弹窗
const windowModal     = $('windowModal')
const windowGrid      = $('windowGrid')
const windowCancelBtn = $('windowCancelBtn')
const windowConfirmBtn = $('windowConfirmBtn')

// 剪辑器弹窗
const trimmerModal    = $('trimmerModal')
const trimmerVideo    = $('trimmerVideo')
const timeline        = $('timeline')
const timelineRange   = $('timelineRange')
const handleStart     = $('handleStart')
const handleEnd       = $('handleEnd')
const trimStartLabel  = $('trimStartLabel')
const trimEndLabel    = $('trimEndLabel')
const trimDurationLabel = $('trimDurationLabel')
const trimStartInput  = $('trimStartInput')
const trimEndInput    = $('trimEndInput')
const reEncodeCheck   = $('reEncodeCheck')
const trimCancelBtn   = $('trimCancelBtn')
const trimConfirmBtn  = $('trimConfirmBtn')

// 分享弹窗
const shareModal      = $('shareModal')
const shareAirDrop    = $('shareAirDrop')
const shareGDrive     = $('shareGDrive')
const shareDropbox    = $('shareDropbox')
const shareOneDrive   = $('shareOneDrive')
const shareTokenArea  = $('shareTokenArea')
const shareTokenInput = $('shareTokenInput')
const sharePathInput  = $('sharePathInput')
const shareCancelBtn  = $('shareCancelBtn')

// 区域选择器
const areaSelector    = $('area-selector')
const areaSelection   = $('areaSelection')
const magnifier       = $('magnifier')
const magnifierCanvas = $('magnifierCanvas')
const areaDims        = $('areaDims')
const areaCancelBtn   = $('areaCancelBtn')
const areaConfirmBtn  = $('areaConfirmBtn')

// 摄像头预览
const cameraPreviewContainer = $('camera-preview-container')
const cameraPreview   = $('camera-preview')

// ══════════════════════════════════════════════════════════════════════════════
// 工具函数
// ══════════════════════════════════════════════════════════════════════════════

function formatTime(seconds) {
  const m = String(Math.floor(seconds / 60)).padStart(2, '0')
  const s = String(Math.floor(seconds % 60)).padStart(2, '0')
  return `${m}:${s}`
}

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function formatDate(iso) {
  const d = new Date(iso)
  return d.toLocaleDateString('zh-CN') + ' ' + d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function setStatus(text, type = 'idle') {
  statusPill.className = `status-pill ${type}`
  const labels = { idle: '就绪', recording: '录制中', processing: '处理中', done: '完成', error: '错误' }
  statusPill.textContent = labels[type] || type
  statusMsg.textContent = text
}

function showToast(msg, type = 'info') {
  const toast = document.createElement('div')
  toast.className = `toast toast-${type}`
  toast.textContent = msg
  document.body.appendChild(toast)
  requestAnimationFrame(() => { toast.classList.add('show') })
  setTimeout(() => {
    toast.classList.remove('show')
    setTimeout(() => toast.remove(), 300)
  }, 3000)
}

function openTab(tabId) {
  document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'))
  document.querySelectorAll('.tab-btn').forEach(el => el.classList.remove('active'))
  const tab = $(`tab-${tabId}`)
  if (tab) tab.classList.add('active')
  document.querySelectorAll(`.tab-btn[data-tab="${tabId}"]`).forEach(el => el.classList.add('active'))
}

function renderMarkdown(md) {
  if (!md) return ''
  return md
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^\| (.+) \|$/gm, line => {
      const cells = line.split('|').filter(c => c.trim())
      return '<tr>' + cells.map(c => `<td>${c.trim()}</td>`).join('') + '</tr>'
    })
    .replace(/(<tr>.*<\/tr>\n?)+/gs, t => `<table>${t}</table>`)
    .replace(/^- (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>.*<\/li>\n?)+/gs, l => `<ul>${l}</ul>`)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n{2,}/g, '<br><br>')
}

// ══════════════════════════════════════════════════════════════════════════════
// 初始化
// ══════════════════════════════════════════════════════════════════════════════

async function init() {
  // 显示保存目录
  const dir = await api.getSaveDir()
  saveDirLabel.textContent = dir.replace(/^.*\/Documents/, '~/Documents')

  // 加载录制文件列表
  await loadRecordings()

  // 初始化颜色选择器
  colorPickerBtn.style.background = state.currentColor

  // 初始化 PIP 摄像头列表
  const camRes = await api.listCameras()
  if (camRes.success) {
    pipCameraSelect.innerHTML = camRes.cameras.map(c =>
      `<option value="${c.id}">${c.name}</option>`
    ).join('')
  }

  // 检查权限
  const perms = await api.checkPermissions()
  if (!perms.microphone) {
    micToggle.title = '麦克风权限未授权 - 点击请求'
    micToggle.style.opacity = '0.5'
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// 录制文件列表
// ══════════════════════════════════════════════════════════════════════════════

async function loadRecordings() {
  const res = await api.getRecordingsList()
  if (!res.success) {
    recordingsInfo.textContent = '加载失败'
    return
  }

  state.recordings = res.files
  state.selectedRecordings.clear()
  renderRecordingsList()
  updateBatchBar()
  recordingCountBadge.textContent = res.files.length
  recordingsInfo.textContent = `${res.files.length} 个文件`
}

function renderRecordingsList() {
  if (state.recordings.length === 0) {
    recordingsPanel.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🎬</div>
        <div>暂无录制文件</div>
        <div style="font-size:12px;color:var(--text-3);margin-top:4px">点击录制按钮开始录制</div>
      </div>`
    return
  }

  recordingsPanel.innerHTML = state.recordings.map((f, i) => {
    const checked = state.selectedRecordings.has(f.path)
    const isVideo = f.ext === 'mp4' || f.ext === 'mov'
    const isAudio = f.ext === 'm4a'
    const icon = isAudio ? '🎵' : '🎬'
    return `
      <div class="recording-item ${checked ? 'selected' : ''}" data-index="${i}" data-path="${f.path}">
        <input type="checkbox" class="rec-checkbox" ${checked ? 'checked' : ''} data-path="${f.path}">
        <div class="rec-icon">${icon}</div>
        <div class="rec-info">
          <div class="rec-name" title="${f.name}">${f.name}</div>
          <div class="rec-meta">${formatFileSize(f.size)} · ${formatDate(f.mtime)}</div>
        </div>
        <div class="rec-actions">
          ${isVideo ? `<button class="icon-btn sm" data-action="transcribe" data-path="${f.path}" title="转写">🔤</button>` : ''}
          ${isVideo ? `<button class="icon-btn sm" data-action="trim" data-path="${f.path}" title="剪辑">✂️</button>` : ''}
          ${isVideo ? `<button class="icon-btn sm" data-action="extract" data-path="${f.path}" title="提取音频">🎵</button>` : ''}
          <button class="icon-btn sm" data-action="share" data-path="${f.path}" title="分享">📤</button>
          <button class="icon-btn sm" data-action="finder" data-path="${f.path}" title="在 Finder 中显示">📁</button>
          <button class="icon-btn sm danger" data-action="delete" data-path="${f.path}" title="删除">🗑</button>
        </div>
      </div>`
  }).join('')

  // 事件委托
  recordingsPanel.onclick = (e) => {
    const btn = e.target.closest('[data-action]')
    if (btn) {
      e.stopPropagation()
      handleRecordingAction(btn.dataset.action, btn.dataset.path)
      return
    }
    const checkbox = e.target.closest('.rec-checkbox')
    if (checkbox) {
      toggleSelectRecording(checkbox.dataset.path)
      return
    }
    const item = e.target.closest('.recording-item')
    if (item) {
      toggleSelectRecording(item.dataset.path)
    }
  }
}

function toggleSelectRecording(path) {
  if (state.selectedRecordings.has(path)) {
    state.selectedRecordings.delete(path)
  } else {
    state.selectedRecordings.add(path)
  }
  renderRecordingsList()
  updateBatchBar()
}

function updateBatchBar() {
  const count = state.selectedRecordings.size
  if (count > 0) {
    batchBar.classList.add('visible')
    batchCount.textContent = `已选 ${count} 个文件`
    transcribeSelectedBtn.disabled = false
  } else {
    batchBar.classList.remove('visible')
    transcribeSelectedBtn.disabled = true
  }
}

async function handleRecordingAction(action, filePath) {
  switch (action) {
    case 'transcribe':
      state.currentTranscribePath = filePath
      openTab('transcript')
      sidebarTranscribeBtn.click()
      await doTranscribe(filePath)
      break

    case 'trim':
      openTrimmer(filePath)
      break

    case 'extract':
      setStatus('正在提取音频...', 'processing')
      const extRes = await api.extractAudio(filePath)
      if (extRes.success) {
        showToast(`✅ 音频已提取: ${extRes.path.split('/').pop()}`, 'success')
        setStatus('音频提取完成', 'done')
        await loadRecordings()
      } else {
        showToast(`❌ 提取失败: ${extRes.error}`, 'error')
        setStatus('提取失败', 'error')
      }
      break

    case 'share':
      state.shareFilePath = filePath
      shareModal.classList.add('active')
      break

    case 'finder':
      await api.openInFinder(filePath)
      break

    case 'delete':
      if (!confirm(`确定删除 ${filePath.split('/').pop()}？`)) return
      const delRes = await api.deleteRecording(filePath)
      if (delRes.success) {
        showToast('已删除', 'success')
        await loadRecordings()
      } else {
        showToast(`删除失败: ${delRes.error}`, 'error')
      }
      break
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// 录制控制
// ══════════════════════════════════════════════════════════════════════════════

function getRecordingOptions() {
  return {
    mode: state.mode === 'pip' ? 'fullscreen' : state.mode,
    micDevice: state.micEnabled ? '0' : undefined,
    sysAudio: state.sysAudioEnabled,
    fps: parseInt(fpsSelect.value) || 30,
    quality: qualitySelect.value || '1080p',
    format: formatSelect.value || 'mp4',
    area: state.areaRect,
    windowBounds: state.selectedWindowBounds,
    // PIP 选项
    webcam: state.pipEnabled ? state.pipConfig : null,
  }
}

async function startRecording() {
  const options = getRecordingOptions()

  // 区域录制：先显示区域选择器
  if (state.mode === 'area' && !state.areaRect) {
    showAreaSelector()
    return
  }

  // 窗口录制：先显示窗口选择器
  if (state.mode === 'window' && !state.selectedWindow) {
    await showWindowSelector()
    return
  }

  setStatus('正在启动录制...', 'recording')
  recBtn.textContent = '⏹'
  recBtn.classList.add('recording')
  annotationBar.classList.add('visible')

  state.elapsedSeconds = 0
  state.timerInterval = setInterval(() => {
    state.elapsedSeconds++
    recTimer.textContent = formatTime(state.elapsedSeconds)
  }, 1000)

  const res = await api.startRecording(options)

  if (!res.success) {
    stopTimer()
    setStatus(`录制失败: ${res.error}`, 'error')
    recBtn.textContent = '⏺'
    recBtn.classList.remove('recording')
    annotationBar.classList.remove('visible')
    showToast(`录制启动失败: ${res.error}`, 'error')
    return
  }

  state.isRecording = true
  state.recordingPath = res.path
  setStatus(`录制中 → ${res.path.split('/').pop()}`, 'recording')

  // 启动摄像头预览（PIP 模式）
  if (state.pipEnabled) {
    startCameraPreview()
  }
}

async function stopRecording() {
  stopTimer()
  setStatus('正在停止录制...', 'processing')
  recBtn.textContent = '⏺'
  recBtn.classList.remove('recording')
  recBtn.disabled = true
  annotationBar.classList.remove('visible')

  stopCameraPreview()

  const res = await api.stopRecording()
  recBtn.disabled = false

  if (!res.success) {
    setStatus(`停止失败: ${res.error}`, 'error')
    showToast(`停止录制失败: ${res.error}`, 'error')
    return
  }

  state.isRecording = false
  state.recordingPath = res.path
  // 重置区域/窗口，便于下次重新选择
  state.areaRect = null
  state.selectedWindow = null
  state.selectedWindowBounds = null

  setStatus(`录制完成 → ${res.path.split('/').pop()}`, 'done')
  showToast('✅ 录制完成！', 'success')
  await loadRecordings()
}

function stopTimer() {
  if (state.timerInterval) {
    clearInterval(state.timerInterval)
    state.timerInterval = null
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// 录制模式切换
// ══════════════════════════════════════════════════════════════════════════════

function setMode(mode) {
  state.mode = mode
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === mode)
  })

  // PIP 模式：自动显示设置弹窗
  if (mode === 'pip') {
    state.pipEnabled = true
    pipModal.classList.add('active')
  } else {
    state.pipEnabled = mode === 'pip'
  }
}

modeGroup.addEventListener('click', (e) => {
  const btn = e.target.closest('.mode-btn')
  if (btn) setMode(btn.dataset.mode)
})

// ══════════════════════════════════════════════════════════════════════════════
// 区域选择器
// ══════════════════════════════════════════════════════════════════════════════

let areaStart = null
let areaEnd = null
let isSelectingArea = false

function showAreaSelector() {
  areaSelector.style.display = 'block'
  areaSelection.style.display = 'none'
  areaDims.textContent = '拖拽选择录制区域'
  areaConfirmBtn.disabled = true
  state.areaRect = null
}

function hideAreaSelector() {
  areaSelector.style.display = 'none'
  areaStart = null
  areaEnd = null
  isSelectingArea = false
}

areaSelector.addEventListener('mousedown', (e) => {
  if (e.target === areaCancelBtn || e.target === areaConfirmBtn) return
  isSelectingArea = true
  areaStart = { x: e.clientX, y: e.clientY }
  areaEnd = { x: e.clientX, y: e.clientY }
  areaSelection.style.display = 'block'
  updateAreaSelection()
})

areaSelector.addEventListener('mousemove', (e) => {
  if (!isSelectingArea) return
  areaEnd = { x: e.clientX, y: e.clientY }
  updateAreaSelection()

  // 放大镜显示
  magnifier.style.display = 'block'
  magnifier.style.left = (e.clientX + 20) + 'px'
  magnifier.style.top = (e.clientY + 20) + 'px'
  drawMagnifier(e.clientX, e.clientY)
})

areaSelector.addEventListener('mouseup', (e) => {
  if (!isSelectingArea) return
  isSelectingArea = false
  magnifier.style.display = 'none'

  const rect = getAreaRect()
  if (rect.width > 10 && rect.height > 10) {
    state.areaRect = rect
    areaConfirmBtn.disabled = false
    areaDims.textContent = `${rect.width} × ${rect.height} — 已选择区域`
  }
})

function updateAreaSelection() {
  const rect = getAreaRect()
  areaSelection.style.left = rect.x + 'px'
  areaSelection.style.top = rect.y + 'px'
  areaSelection.style.width = rect.width + 'px'
  areaSelection.style.height = rect.height + 'px'
  areaDims.textContent = `${rect.width} × ${rect.height}`
}

function getAreaRect() {
  if (!areaStart || !areaEnd) return { x: 0, y: 0, width: 0, height: 0 }
  const x = Math.min(areaStart.x, areaEnd.x)
  const y = Math.min(areaStart.y, areaEnd.y)
  const w = Math.abs(areaEnd.x - areaStart.x)
  const h = Math.abs(areaEnd.y - areaStart.y)
  return { x, y, width: w, height: h }
}

function drawMagnifier(mx, my) {
  const ctx = magnifierCanvas.getContext('2d')
  // 简化放大镜：显示十字准星 + 坐标
  ctx.fillStyle = '#1c1c1e'
  ctx.fillRect(0, 0, 80, 80)
  ctx.strokeStyle = '#0a84ff'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(40, 0); ctx.lineTo(40, 80)
  ctx.moveTo(0, 40); ctx.lineTo(80, 40)
  ctx.stroke()
  ctx.fillStyle = '#f2f2f7'
  ctx.font = '10px monospace'
  ctx.textAlign = 'center'
  ctx.fillText(`${mx},${my}`, 40, 70)
}

areaCancelBtn.addEventListener('click', () => {
  hideAreaSelector()
  state.areaRect = null
})

areaConfirmBtn.addEventListener('click', async () => {
  hideAreaSelector()
  // 区域已选好，开始录制
  const options = getRecordingOptions()
  await _doStartRecording(options)
})

// ══════════════════════════════════════════════════════════════════════════════
// 窗口选择器
// ══════════════════════════════════════════════════════════════════════════════

async function showWindowSelector() {
  windowModal.classList.add('active')
  windowGrid.innerHTML = '<div style="color:var(--text-2);padding:20px">加载窗口列表...</div>'

  const res = await api.listWindows()
  if (!res.success || res.windows.length === 0) {
    windowGrid.innerHTML = '<div style="color:var(--text-2);padding:20px">未找到可录制的窗口</div>'
    return
  }

  windowGrid.innerHTML = res.windows.map(w => `
    <div class="window-item" data-id="${w.id}" data-name="${w.name}" title="${w.name}">
      <img class="window-thumb" src="${w.thumbnail}" alt="">
      <div class="window-name">${w.name.length > 20 ? w.name.slice(0, 18) + '…' : w.name}</div>
    </div>
  `).join('')

  windowGrid.querySelectorAll('.window-item').forEach(item => {
    item.addEventListener('click', () => {
      windowGrid.querySelectorAll('.window-item').forEach(i => i.classList.remove('active'))
      item.classList.add('active')
      state.selectedWindow = {
        id: item.dataset.id,
        name: item.dataset.name,
      }
      windowConfirmBtn.disabled = false
    })
  })

  windowConfirmBtn.disabled = true
}

windowCancelBtn.addEventListener('click', () => {
  windowModal.classList.remove('active')
  state.selectedWindow = null
})

windowConfirmBtn.addEventListener('click', async () => {
  windowModal.classList.remove('active')
  if (!state.selectedWindow) return
  // 窗口边界（简化：使用全屏，实际 ffmpeg 通过 desktopCapturer 的 sourceId 在渲染进程捕获）
  state.selectedWindowBounds = { x: 0, y: 0, width: 1920, height: 1080 }
  const options = getRecordingOptions()
  await _doStartRecording(options)
})

// 内部实际开始录制（避免重复逻辑）
async function _doStartRecording(options) {
  setStatus('正在启动录制...', 'recording')
  recBtn.textContent = '⏹'
  recBtn.classList.add('recording')
  annotationBar.classList.add('visible')

  state.elapsedSeconds = 0
  state.timerInterval = setInterval(() => {
    state.elapsedSeconds++
    recTimer.textContent = formatTime(state.elapsedSeconds)
  }, 1000)

  const res = await api.startRecording(options)
  if (!res.success) {
    stopTimer()
    setStatus(`录制失败: ${res.error}`, 'error')
    recBtn.textContent = '⏺'
    recBtn.classList.remove('recording')
    annotationBar.classList.remove('visible')
    showToast(`录制启动失败: ${res.error}`, 'error')
    return
  }

  state.isRecording = true
  state.recordingPath = res.path
  setStatus(`录制中 → ${res.path.split('/').pop()}`, 'recording')

  if (state.pipEnabled) startCameraPreview()
}

// ══════════════════════════════════════════════════════════════════════════════
// 摄像头预览（PIP）
// ══════════════════════════════════════════════════════════════════════════════

let cameraStream = null

async function startCameraPreview() {
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: state.pipConfig.cameraId || undefined },
      audio: false,
    })
    cameraPreview.srcObject = cameraStream
    cameraPreviewContainer.style.display = 'flex'

    // 定位到选择的角落
    const posMap = {
      tl: { bottom: 'auto', right: 'auto', top: '16px', left: '16px' },
      tr: { bottom: 'auto', left: 'auto', top: '16px', right: '16px' },
      bl: { top: 'auto', right: 'auto', bottom: '16px', left: '16px' },
      br: { top: 'auto', left: 'auto', bottom: '16px', right: '16px' },
    }
    Object.assign(cameraPreviewContainer.style, posMap[state.pipConfig.position] || posMap.br)
    const size = state.pipConfig.size || 160
    cameraPreviewContainer.style.width = size + 'px'
    cameraPreviewContainer.style.height = size + 'px'
    if (state.pipConfig.shadow) {
      cameraPreviewContainer.style.boxShadow = `0 4px 20px rgba(0,0,0,0.5), 0 0 0 ${state.pipConfig.borderWidth}px ${state.pipConfig.borderColor}`
    } else {
      cameraPreviewContainer.style.boxShadow = `0 0 0 ${state.pipConfig.borderWidth}px ${state.pipConfig.borderColor}`
    }
  } catch (e) {
    showToast(`摄像头访问失败: ${e.message}`, 'error')
  }
}

function stopCameraPreview() {
  if (cameraStream) {
    cameraStream.getTracks().forEach(t => t.stop())
    cameraStream = null
  }
  cameraPreviewContainer.style.display = 'none'
}

// ══════════════════════════════════════════════════════════════════════════════
// PIP 设置弹窗
// ══════════════════════════════════════════════════════════════════════════════

pipSizeRange.addEventListener('input', () => {
  pipSizeLabel.textContent = pipSizeRange.value + 'px'
})
pipBorderRange.addEventListener('input', () => {
  pipBorderLabel.textContent = pipBorderRange.value + 'px'
})
pipShadowToggle.addEventListener('click', () => {
  pipShadowToggle.classList.toggle('on')
})

// 位置按钮
document.querySelectorAll('.pip-pos-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.pip-pos-btn').forEach(b => b.classList.remove('active'))
    btn.classList.add('active')
  })
})

pipCancelBtn.addEventListener('click', () => {
  pipModal.classList.remove('active')
  if (state.mode === 'pip') setMode('fullscreen')
})

pipConfirmBtn.addEventListener('click', () => {
  const activePos = document.querySelector('.pip-pos-btn.active')
  state.pipConfig = {
    cameraId: pipCameraSelect.value,
    position: activePos ? activePos.dataset.pos : 'br',
    size: parseInt(pipSizeRange.value),
    borderWidth: parseInt(pipBorderRange.value),
    borderColor: pipBorderColor.value,
    shadow: pipShadowToggle.classList.contains('on'),
  }
  state.pipEnabled = true
  pipModal.classList.remove('active')
  showToast('摄像头叠加已配置', 'success')
})

// ══════════════════════════════════════════════════════════════════════════════
// 音频开关
// ══════════════════════════════════════════════════════════════════════════════

micToggle.addEventListener('click', async () => {
  if (!state.micEnabled) {
    // 请求麦克风权限
    const res = await api.requestMicrophone()
    if (!res.success) {
      showToast('麦克风权限被拒绝，请在系统设置中授权', 'error')
      return
    }
  }
  state.micEnabled = !state.micEnabled
  micToggle.classList.toggle('active', state.micEnabled)
  micToggle.title = state.micEnabled ? '麦克风（开）' : '麦克风（关）'
})

sysToggle.addEventListener('click', () => {
  state.sysAudioEnabled = !state.sysAudioEnabled
  sysToggle.classList.toggle('active', state.sysAudioEnabled)
  sysToggle.title = state.sysAudioEnabled ? '系统声音（开）' : '系统声音（关）'
  if (state.sysAudioEnabled) {
    showToast('⚠️ 系统声音录制需要配置 BlackHole 虚拟声卡或 macOS 14+', 'info')
  }
})

// ══════════════════════════════════════════════════════════════════════════════
// 标注工具栏
// ══════════════════════════════════════════════════════════════════════════════

document.querySelectorAll('.ann-tool[data-tool]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.ann-tool[data-tool]').forEach(b => b.classList.remove('active'))
    btn.classList.add('active')
    state.currentTool = btn.dataset.tool
  })
})

colorPickerBtn.addEventListener('click', () => { colorInput.click() })
colorInput.addEventListener('input', () => {
  state.currentColor = colorInput.value
  colorPickerBtn.style.background = state.currentColor
})

undoBtn.addEventListener('click', () => {
  if (state.annotHistory.length > 0) {
    state.annotHistory.pop()
    // 撤销标注：实际通过 canvas 恢复快照实现（这里通知主进程）
    showToast('已撤销', 'info')
  }
})

clearAnnotBtn.addEventListener('click', () => {
  state.annotHistory = []
  showToast('标注已清除', 'info')
})

// ══════════════════════════════════════════════════════════════════════════════
// 转写
// ══════════════════════════════════════════════════════════════════════════════

async function doTranscribe(filePath) {
  openTab('transcript')
  setStatus('Whisper 转写中...', 'processing')
  transcriptBody.innerHTML = `
    <div class="loading-state">
      <div class="spinner"></div>
      <div>正在加载 Whisper 模型并转写...<br><span style="font-size:12px;color:var(--text-3)">首次运行需下载模型，请耐心等待</span></div>
    </div>`

  const res = await api.transcribe(filePath)

  if (!res.success) {
    transcriptBody.innerHTML = `<div class="empty-state" style="color:var(--red)">❌ 转写失败: ${res.error}</div>`
    setStatus('转写失败', 'error')
    return
  }

  state.transcript = res.text
  state.segments = res.segments || []
  state.currentTranscribePath = filePath
  renderTranscript(state.segments, res.text)
  setStatus('转写完成', 'done')
  exportSrtBtn.disabled = false
  exportSubtitleBtn.disabled = false
  genSummaryBtn.disabled = false
  showToast('✅ 转写完成！', 'success')
}

function renderTranscript(segments, fullText) {
  if (!segments || segments.length === 0) {
    transcriptBody.innerHTML = `<div class="transcript-full">${fullText || '（无内容）'}</div>`
    transcriptSegCount.textContent = '1 段'
    return
  }

  transcriptBody.innerHTML = segments.map(seg => `
    <div class="segment">
      <span class="seg-time">${formatTime(seg.start)}</span>
      <span class="seg-text">${seg.text.trim()}</span>
    </div>
  `).join('')
  transcriptSegCount.textContent = `${segments.length} 段`
  transcriptBody.scrollTop = 0
}

// 导出 SRT
exportSrtBtn.addEventListener('click', async () => {
  if (!state.segments.length || !state.currentTranscribePath) return
  const res = await api.exportWithSubtitles({
    videoPath: state.currentTranscribePath,
    segments: state.segments,
    subtitleStyle: {},
  })
  if (res.success) {
    showToast(`✅ SRT 已导出: ${res.srtPath.split('/').pop()}`, 'success')
    await api.openInFinder(res.srtPath)
  } else {
    showToast(`导出失败: ${res.error}`, 'error')
  }
})

// 烧录字幕
exportSubtitleBtn.addEventListener('click', async () => {
  if (!state.segments.length || !state.currentTranscribePath) return
  setStatus('正在烧录字幕...', 'processing')
  const res = await api.exportWithSubtitles({
    videoPath: state.currentTranscribePath,
    segments: state.segments,
    subtitleStyle: {},
  })
  if (res.success) {
    setStatus('字幕烧录完成', 'done')
    showToast(`✅ 视频已导出: ${res.path.split('/').pop()}`, 'success')
    await loadRecordings()
  } else {
    setStatus('字幕烧录失败', 'error')
    showToast(`烧录失败: ${res.error}`, 'error')
  }
})

// ══════════════════════════════════════════════════════════════════════════════
// 会议纪要
// ══════════════════════════════════════════════════════════════════════════════

genSummaryBtn.addEventListener('click', async () => {
  if (!state.transcript) return
  openTab('summary')
  genSummaryBtn.disabled = true
  summaryBody.innerHTML = `
    <div class="loading-state">
      <div class="spinner"></div>
      <div>正在调用 Kimi AI 生成纪要...</div>
    </div>`

  const res = await api.generateSummary(state.transcript)

  if (!res.success) {
    summaryBody.innerHTML = `<div class="empty-state" style="color:var(--red)">❌ 生成失败: ${res.error}</div>`
    genSummaryBtn.disabled = false
    return
  }

  summaryBody.innerHTML = `<div class="summary-content">${renderMarkdown(res.summary)}</div>`
  genSummaryBtn.disabled = false
  copySummaryBtn.disabled = false
  showToast('✅ 纪要已生成！', 'success')
})

copySummaryBtn.addEventListener('click', () => {
  const content = summaryBody.querySelector('.summary-content')
  if (content) {
    navigator.clipboard.writeText(content.innerText)
    showToast('✅ 已复制到剪贴板', 'success')
  }
})

// ══════════════════════════════════════════════════════════════════════════════
// 批量操作
// ══════════════════════════════════════════════════════════════════════════════

selectAllBtn.addEventListener('click', () => {
  if (state.selectedRecordings.size === state.recordings.length) {
    state.selectedRecordings.clear()
  } else {
    state.recordings.forEach(f => state.selectedRecordings.add(f.path))
  }
  renderRecordingsList()
  updateBatchBar()
})

transcribeSelectedBtn.addEventListener('click', async () => {
  const paths = [...state.selectedRecordings].filter(p => /\.(mp4|mov|m4a)$/.test(p))
  if (paths.length === 0) return
  // 转写第一个选中的文件（批量转写可按需扩展）
  await doTranscribe(paths[0])
})

batchExportBtn.addEventListener('click', async () => {
  const paths = [...state.selectedRecordings]
  if (paths.length === 0) return
  setStatus(`正在批量提取 ${paths.length} 个文件的音频...`, 'processing')
  let success = 0
  for (const p of paths) {
    if (/\.(mp4|mov)$/.test(p)) {
      const res = await api.extractAudio(p)
      if (res.success) success++
    }
  }
  setStatus(`批量提取完成: ${success} 个成功`, 'done')
  showToast(`✅ 批量提取音频完成（${success}/${paths.length}）`, 'success')
  await loadRecordings()
})

batchDeleteBtn.addEventListener('click', async () => {
  const paths = [...state.selectedRecordings]
  if (!confirm(`确定删除选中的 ${paths.length} 个文件？`)) return
  let success = 0
  for (const p of paths) {
    const res = await api.deleteRecording(p)
    if (res.success) success++
  }
  showToast(`✅ 已删除 ${success} 个文件`, 'success')
  state.selectedRecordings.clear()
  await loadRecordings()
})

// ══════════════════════════════════════════════════════════════════════════════
// 视频剪辑器
// ══════════════════════════════════════════════════════════════════════════════

function openTrimmer(filePath) {
  state.trimVideoPath = filePath
  trimmerModal.classList.add('active')
  trimmerVideo.src = `file://${filePath}`
  trimmerVideo.load()

  trimmerVideo.addEventListener('loadedmetadata', () => {
    state.trimDuration = trimmerVideo.duration
    state.trimStart = 0
    state.trimEnd = trimmerVideo.duration
    trimStartInput.max = trimmerVideo.duration
    trimEndInput.max = trimmerVideo.duration
    trimEndInput.value = trimmerVideo.duration.toFixed(1)
    trimStartInput.value = '0'
    updateTrimLabels()
    updateTimelineRange()
  }, { once: true })
}

function updateTrimLabels() {
  trimStartLabel.textContent = formatTime(Math.round(state.trimStart))
  trimEndLabel.textContent   = formatTime(Math.round(state.trimEnd))
  trimDurationLabel.textContent = `总时长 ${formatTime(Math.round(state.trimDuration))}`
}

function updateTimelineRange() {
  const total = state.trimDuration || 1
  const leftPct  = (state.trimStart / total) * 100
  const rightPct = (state.trimEnd   / total) * 100
  handleStart.style.left  = leftPct + '%'
  handleEnd.style.left    = rightPct + '%'
  timelineRange.style.left  = leftPct + '%'
  timelineRange.style.width = (rightPct - leftPct) + '%'
}

// 拖动时间轴句柄
let isDragging = null
timeline.addEventListener('mousedown', (e) => {
  const rect = timeline.getBoundingClientRect()
  const pct = (e.clientX - rect.left) / rect.width
  const t = pct * state.trimDuration

  // 判断拖的是哪个句柄
  const startPct = state.trimStart / state.trimDuration
  const endPct   = state.trimEnd   / state.trimDuration
  const distStart = Math.abs(pct - startPct)
  const distEnd   = Math.abs(pct - endPct)
  isDragging = distStart < distEnd ? 'start' : 'end'
})

document.addEventListener('mousemove', (e) => {
  if (!isDragging) return
  const rect = timeline.getBoundingClientRect()
  const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
  const t = pct * state.trimDuration

  if (isDragging === 'start') {
    state.trimStart = Math.min(t, state.trimEnd - 0.1)
    trimStartInput.value = state.trimStart.toFixed(1)
  } else {
    state.trimEnd = Math.max(t, state.trimStart + 0.1)
    trimEndInput.value = state.trimEnd.toFixed(1)
  }
  updateTrimLabels()
  updateTimelineRange()
})

document.addEventListener('mouseup', () => { isDragging = null })

trimStartInput.addEventListener('input', () => {
  state.trimStart = Math.max(0, Math.min(parseFloat(trimStartInput.value) || 0, state.trimEnd - 0.1))
  updateTrimLabels()
  updateTimelineRange()
})

trimEndInput.addEventListener('input', () => {
  state.trimEnd = Math.max(state.trimStart + 0.1, Math.min(parseFloat(trimEndInput.value) || state.trimDuration, state.trimDuration))
  updateTrimLabels()
  updateTimelineRange()
})

trimCancelBtn.addEventListener('click', () => {
  trimmerModal.classList.remove('active')
  trimmerVideo.src = ''
})

trimConfirmBtn.addEventListener('click', async () => {
  if (!state.trimVideoPath) return
  trimmerModal.classList.remove('active')
  setStatus('正在剪辑视频...', 'processing')

  const res = await api.trimVideo({
    inputPath: state.trimVideoPath,
    startSec: state.trimStart,
    endSec: state.trimEnd,
    reEncode: reEncodeCheck.checked,
  })

  trimmerVideo.src = ''
  if (res.success) {
    setStatus('剪辑完成', 'done')
    showToast(`✅ 剪辑完成: ${res.path.split('/').pop()}`, 'success')
    await loadRecordings()
  } else {
    setStatus('剪辑失败', 'error')
    showToast(`剪辑失败: ${res.error}`, 'error')
  }
})

// ══════════════════════════════════════════════════════════════════════════════
// 分享弹窗
// ══════════════════════════════════════════════════════════════════════════════

shareAirDrop.addEventListener('click', async () => {
  if (!state.shareFilePath) return
  shareModal.classList.remove('active')
  setStatus('正在通过 AirDrop 分享...', 'processing')
  const res = await api.shareAirdrop(state.shareFilePath)
  if (res.success) {
    setStatus('AirDrop 分享已打开', 'done')
  } else {
    showToast(`AirDrop 失败: ${res.error}`, 'error')
    setStatus('分享失败', 'error')
  }
})

function showTokenInput(target) {
  state.shareTarget = target
  shareTokenArea.style.display = 'block'
  shareTokenInput.focus()
}

shareGDrive.addEventListener('click', () => showTokenInput('gdrive'))
shareDropbox.addEventListener('click', () => showTokenInput('dropbox'))
shareOneDrive.addEventListener('click', () => showTokenInput('onedrive'))

// 提交上传
const shareSubmitBtn = document.createElement('button')
shareSubmitBtn.className = 'btn btn-primary'
shareSubmitBtn.textContent = '上传'
shareSubmitBtn.style.marginTop = '8px'
shareTokenArea && shareTokenArea.appendChild(shareSubmitBtn)

shareSubmitBtn.addEventListener('click', async () => {
  const token = shareTokenInput.value.trim()
  if (!token) { showToast('请先粘贴 Access Token', 'error'); return }
  shareModal.classList.remove('active')
  setStatus(`正在上传到 ${state.shareTarget}...`, 'processing')

  let res
  if (state.shareTarget === 'gdrive') {
    res = await api.uploadGoogleDrive({ filePath: state.shareFilePath, accessToken: token })
  } else if (state.shareTarget === 'dropbox') {
    res = await api.uploadDropbox({ filePath: state.shareFilePath, accessToken: token, destPath: sharePathInput.value || undefined })
  } else if (state.shareTarget === 'onedrive') {
    res = await api.uploadOneDrive({ filePath: state.shareFilePath, accessToken: token, destPath: sharePathInput.value || undefined })
  }

  if (res && res.success) {
    setStatus('上传完成', 'done')
    showToast(`✅ 上传成功${res.url ? ': ' + res.url : ''}`, 'success')
  } else {
    setStatus('上传失败', 'error')
    showToast(`上传失败: ${res ? res.error : '未知错误'}`, 'error')
  }
})

shareCancelBtn.addEventListener('click', () => {
  shareModal.classList.remove('active')
  shareTokenArea.style.display = 'none'
  shareTokenInput.value = ''
})

// 点击遮罩关闭模态框
document.querySelectorAll('.modal-overlay').forEach(overlay => {
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) {
      overlay.classList.remove('active')
    }
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 主工具栏事件
// ══════════════════════════════════════════════════════════════════════════════

// 录制按钮
recBtn.addEventListener('click', async () => {
  if (state.isRecording) {
    await stopRecording()
  } else {
    await startRecording()
  }
})

// 设置按钮（摄像头叠加）
settingsBtn.addEventListener('click', () => {
  pipModal.classList.add('active')
})

// 导入文件
importBtn.addEventListener('click', async () => {
  const filePath = await api.selectFile()
  if (filePath) {
    state.currentTranscribePath = filePath
    setStatus(`已选择: ${filePath.split('/').pop()}`, 'idle')
    // 如果是视频/音频，直接跳到转写
    if (/\.(mp4|mov|m4a|mp3|wav)$/.test(filePath)) {
      openTab('transcript')
      sidebarTranscribeBtn.click()
      await doTranscribe(filePath)
    }
  }
})

// 刷新列表
refreshBtn.addEventListener('click', async () => {
  await loadRecordings()
  showToast('已刷新', 'info')
})

// 侧边栏导航
sidebarTranscribeBtn.addEventListener('click', () => openTab('transcript'))
sidebarSummaryBtn.addEventListener('click', () => openTab('summary'))

// Tab 栏切换
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => openTab(btn.dataset.tab))
})

// ══════════════════════════════════════════════════════════════════════════════
// Toast 样式注入
// ══════════════════════════════════════════════════════════════════════════════

const toastStyle = document.createElement('style')
toastStyle.textContent = `
  .toast {
    position: fixed;
    bottom: 60px;
    left: 50%;
    transform: translateX(-50%) translateY(20px);
    background: var(--bg-3);
    color: var(--text);
    padding: 10px 20px;
    border-radius: 20px;
    font-size: 13px;
    opacity: 0;
    transition: opacity 0.25s, transform 0.25s;
    z-index: 9999;
    pointer-events: none;
    white-space: nowrap;
    box-shadow: var(--shadow);
  }
  .toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
  .toast-success { background: var(--green); color: #000; }
  .toast-error   { background: var(--red);   color: #fff; }
  .toast-info    { background: var(--bg-3);  color: var(--text); }
  .loading-state {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 24px;
    color: var(--text-2);
    font-size: 13px;
  }
  .spinner {
    width: 18px; height: 18px;
    border: 2px solid var(--bg-3);
    border-top-color: var(--blue);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
    flex-shrink: 0;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    min-height: 120px;
    color: var(--text-3);
    font-size: 13px;
    gap: 8px;
  }
  .empty-icon { font-size: 32px; }
  .segment { display: flex; gap: 12px; padding: 8px 16px; border-bottom: 1px solid var(--border); }
  .segment:last-child { border-bottom: none; }
  .seg-time { font-size: 11px; color: var(--text-3); min-width: 44px; white-space: nowrap; padding-top: 2px; }
  .seg-text { font-size: 14px; line-height: 1.7; color: var(--text); }
  .transcript-full { padding: 16px; font-size: 14px; line-height: 1.8; color: var(--text); }
  .summary-content { padding: 16px; font-size: 13px; line-height: 1.8; color: var(--text); }
  .summary-content h2 { font-size: 14px; margin: 16px 0 8px; }
  .summary-content h2:first-child { margin-top: 0; }
  .summary-content ul { padding-left: 18px; }
  .summary-content li { margin: 4px 0; }
  .summary-content table { width: 100%; border-collapse: collapse; font-size: 12px; margin: 8px 0; }
  .summary-content th, .summary-content td { padding: 6px 8px; border: 1px solid var(--border); }
  .summary-content th { background: var(--bg-2); }
  .recording-item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--border);
    cursor: pointer;
    transition: background 0.15s;
  }
  .recording-item:hover  { background: var(--bg-2); }
  .recording-item.selected { background: var(--blue-dim); }
  .rec-checkbox { width: 14px; height: 14px; cursor: pointer; flex-shrink: 0; }
  .rec-icon { font-size: 18px; flex-shrink: 0; }
  .rec-info { flex: 1; min-width: 0; }
  .rec-name { font-size: 13px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rec-meta { font-size: 11px; color: var(--text-3); margin-top: 2px; }
  .rec-actions { display: flex; gap: 4px; flex-shrink: 0; opacity: 0; transition: opacity 0.15s; }
  .recording-item:hover .rec-actions { opacity: 1; }
  .icon-btn.sm { width: 28px; height: 28px; font-size: 14px; border-radius: 6px; display: flex; align-items: center; justify-content: center; }
  .icon-btn.sm:hover { background: var(--bg-3); }
  .icon-btn.sm.danger:hover { background: var(--red-dim); }
  .batch-bar.visible { display: flex !important; }
  .window-item { cursor: pointer; border-radius: 8px; overflow: hidden; border: 2px solid transparent; transition: border-color 0.15s; }
  .window-item.active { border-color: var(--blue); }
  .window-item:hover { border-color: var(--border-light); }
  .window-thumb { width: 100%; aspect-ratio: 16/9; object-fit: cover; display: block; }
  .window-name { font-size: 11px; color: var(--text-2); padding: 4px; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`
document.head.appendChild(toastStyle)

// ══════════════════════════════════════════════════════════════════════════════
// 启动
// ══════════════════════════════════════════════════════════════════════════════
init()
