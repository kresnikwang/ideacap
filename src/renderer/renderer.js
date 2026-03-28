// src/renderer/renderer.js
'use strict'

const api = window.api

// ══════════════════════════════════════════════════════════════
// 工具函数
// ══════════════════════════════════════════════════════════════

function fmtTime(sec) {
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60)
  return `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`
}
function fmtSize(b) {
  if (b < 1024*1024) return (b/1024).toFixed(0)+' KB'
  if (b < 1024*1024*1024) return (b/1024/1024).toFixed(1)+' MB'
  return (b/1024/1024/1024).toFixed(2)+' GB'
}
function fmtDate(iso) {
  const d = new Date(iso), now = new Date()
  const diff = (now - d) / 1000
  if (diff < 86400) return '今天 ' + d.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})
  if (diff < 172800) return '昨天'
  return d.toLocaleDateString('zh-CN')
}
function toast(msg, type='') {
  const el = document.getElementById('toast')
  el.textContent = msg
  el.className = `toast show ${type}`
  clearTimeout(el._t)
  el._t = setTimeout(() => { el.className = 'toast' }, 3000)
}
function $(id) { return document.getElementById(id) }

// ══════════════════════════════════════════════════════════════
// Tab 导航
// ══════════════════════════════════════════════════════════════

document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'))
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'))
    btn.classList.add('active')
    document.getElementById(btn.dataset.view).classList.add('active')
    if (btn.dataset.view === 'viewFiles') loadFiles()
  })
})

function switchView(viewId) {
  document.querySelectorAll('.tab').forEach(b => {
    b.classList.toggle('active', b.dataset.view === viewId)
  })
  document.querySelectorAll('.view').forEach(v => {
    v.classList.toggle('active', v.id === viewId)
  })
  if (viewId === 'viewFiles') loadFiles()
}

// ══════════════════════════════════════════════════════════════
// 录制模式
// ══════════════════════════════════════════════════════════════

let currentMode = 'fullscreen'

document.querySelectorAll('.mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'))
    btn.classList.add('active')
    currentMode = btn.dataset.mode
  })
})

// Toggle 开关
document.querySelectorAll('.toggle').forEach(t => {
  t.addEventListener('click', () => t.classList.toggle('on'))
})

// ══════════════════════════════════════════════════════════════
// 录制控制
// ══════════════════════════════════════════════════════════════

let isRecording = false
let timerInterval = null
let elapsed = 0

$('recBtn').addEventListener('click', async () => {
  if (!isRecording) await startRecording()
  else              await stopRecording()
})

async function startRecording() {
  // 窗口录制：先弹窗口选择
  if (currentMode === 'window') {
    await showWindowSelector()
    return
  }

  const opts = buildRecordOpts()
  $('recBtn').textContent = '⏹'
  $('recBtn').classList.add('recording')
  $('recHint').textContent = '录制中...'
  $('recTimer').style.display = 'block'
  $('annotBar').classList.add('visible')
  elapsed = 0
  timerInterval = setInterval(() => {
    elapsed++
    $('recTimer').textContent = fmtTime(elapsed)
  }, 1000)

  const res = await api.startRecording(opts)
  if (!res.success) {
    stopUIReset()
    toast(`录制失败: ${res.error}`, 'error')
    return
  }
  isRecording = true
}

async function stopRecording() {
  const res = await api.stopRecording()
  stopUIReset()
  isRecording = false
  if (res.success) {
    toast('✅ 录制完成！', 'success')
    loadRecentFiles()
  } else {
    toast(`停止失败: ${res.error}`, 'error')
  }
}

function stopUIReset() {
  clearInterval(timerInterval)
  $('recBtn').textContent = '⏺'
  $('recBtn').classList.remove('recording')
  $('recHint').textContent = '点击开始录制'
  $('recTimer').style.display = 'none'
  $('recTimer').textContent = '00:00'
  $('annotBar').classList.remove('visible')
  elapsed = 0
}

function buildRecordOpts() {
  return {
    mode:     currentMode,
    micDevice: $('micToggle').classList.contains('on') ? '0' : null,
    sysAudio:  $('sysToggle').classList.contains('on'),
    fps:      parseInt($('fpsSelect').value),
    quality:  $('qualitySelect').value,
    format:   $('formatSelect').value,
  }
}

// ══════════════════════════════════════════════════════════════
// 标注工具栏
// ══════════════════════════════════════════════════════════════

document.querySelectorAll('.ann-btn[data-tool]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.ann-btn[data-tool]').forEach(b => b.classList.remove('active'))
    btn.classList.add('active')
  })
})
document.querySelectorAll('.color-dot').forEach(dot => {
  dot.addEventListener('click', () => {
    document.querySelectorAll('.color-dot').forEach(d => d.classList.remove('active'))
    dot.classList.add('active')
  })
})

// ══════════════════════════════════════════════════════════════
// 窗口选择弹窗
// ══════════════════════════════════════════════════════════════

let selectedWindowId = null

async function showWindowSelector() {
  $('windowModal').classList.add('show')
  $('windowGrid').innerHTML = '<div style="color:var(--text3);font-size:12px">加载窗口列表...</div>'
  $('windowConfirmBtn').disabled = true
  selectedWindowId = null

  const res = await api.listWindows()
  if (!res.success || !res.windows.length) {
    $('windowGrid').innerHTML = '<div style="color:var(--text3);font-size:12px">未找到可录制的窗口</div>'
    return
  }

  $('windowGrid').innerHTML = res.windows.map(w => `
    <div class="win-item" data-id="${w.id}">
      <img class="win-thumb" src="${w.thumbnail}" alt="">
      <div class="win-name">${w.name}</div>
    </div>
  `).join('')

  $('windowGrid').querySelectorAll('.win-item').forEach(item => {
    item.addEventListener('click', () => {
      $('windowGrid').querySelectorAll('.win-item').forEach(i => i.classList.remove('active'))
      item.classList.add('active')
      selectedWindowId = item.dataset.id
      $('windowConfirmBtn').disabled = false
    })
  })
}

$('windowModalClose').addEventListener('click', () => { $('windowModal').classList.remove('show') })
$('windowCancelBtn').addEventListener('click',  () => { $('windowModal').classList.remove('show') })
$('windowConfirmBtn').addEventListener('click', async () => {
  $('windowModal').classList.remove('show')
  const opts = { ...buildRecordOpts(), mode: 'window', windowId: selectedWindowId }
  $('recBtn').textContent = '⏹'
  $('recBtn').classList.add('recording')
  $('recHint').textContent = '录制中...'
  $('recTimer').style.display = 'block'
  $('annotBar').classList.add('visible')
  elapsed = 0
  timerInterval = setInterval(() => { elapsed++; $('recTimer').textContent = fmtTime(elapsed) }, 1000)
  const res = await api.startRecording(opts)
  if (!res.success) { stopUIReset(); toast(`录制失败: ${res.error}`, 'error'); return }
  isRecording = true
})

// ══════════════════════════════════════════════════════════════
// 文件列表
// ══════════════════════════════════════════════════════════════

let allFiles = []
let selectedFiles = new Set()

async function loadFiles() {
  const res = await api.getRecordings()
  if (!res.success) { toast('加载失败', 'error'); return }
  allFiles = res.files
  selectedFiles.clear()
  renderFiles()
}

async function loadRecentFiles() {
  const res = await api.getRecordings()
  if (!res.success) return
  allFiles = res.files
  renderRecentFiles(res.files.slice(0, 5))
}

function renderRecentFiles(files) {
  const el = $('recentList')
  if (!files.length) {
    el.innerHTML = '<div style="color:var(--text3);font-size:12px;padding:8px 0">暂无录制文件</div>'
    return
  }
  const icons = { mp4:'🎬', mov:'🎬', m4a:'🎵' }
  el.innerHTML = files.map(f => `
    <div class="recent-item" data-path="${f.path}">
      <div class="recent-thumb">${icons[f.ext]||'🎬'}<span class="dur">${fmtSize(f.size)}</span></div>
      <div class="recent-info">
        <div class="recent-name">${f.name}</div>
        <div class="recent-meta">${fmtDate(f.mtime)}</div>
      </div>
    </div>
  `).join('')
  el.querySelectorAll('.recent-item').forEach(item => {
    item.addEventListener('click', () => {
      switchView('viewFiles')
    })
  })
}

function getFilteredFiles() {
  const q = $('searchInput').value.toLowerCase()
  const sort = $('sortSelect').value
  let files = allFiles.filter(f => f.name.toLowerCase().includes(q))
  if (sort === 'name') files.sort((a,b) => a.name.localeCompare(b.name))
  else if (sort === 'size') files.sort((a,b) => b.size - a.size)
  return files
}

function renderFiles() {
  const files = getFilteredFiles()
  const el = $('fileList')
  if (!files.length) {
    el.innerHTML = `<div class="empty-state"><span class="empty-icon">🎬</span>暂无录制文件</div>`
    updateBatchBar()
    return
  }
  const icons = { mp4:'🎬', mov:'🎬', m4a:'🎵' }
  el.innerHTML = files.map(f => `
    <div class="file-item ${selectedFiles.has(f.path)?'selected':''}" data-path="${f.path}">
      <div class="file-check">${selectedFiles.has(f.path)?'✓':''}</div>
      <div class="file-thumb">${icons[f.ext]||'🎬'}<span class="dur">${fmtSize(f.size)}</span></div>
      <div class="file-info">
        <div class="file-name">${f.name}</div>
        <div class="file-meta">${fmtDate(f.mtime)}</div>
      </div>
      <div class="file-actions">
        ${f.ext!=='m4a'?`<button class="act-btn" data-action="transcribe" data-path="${f.path}" title="转写">🔤</button>`:''}
        ${f.ext!=='m4a'?`<button class="act-btn" data-action="trim" data-path="${f.path}" title="剪辑">✂️</button>`:''}
        ${f.ext!=='m4a'?`<button class="act-btn" data-action="extract" data-path="${f.path}" title="提取音频">🎵</button>`:''}
        <button class="act-btn" data-action="finder" data-path="${f.path}" title="在 Finder 中显示">📁</button>
        <button class="act-btn danger" data-action="delete" data-path="${f.path}" title="删除">🗑</button>
      </div>
    </div>
  `).join('')

  // 事件委托
  el.querySelectorAll('[data-action]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation()
      handleFileAction(btn.dataset.action, btn.dataset.path)
    })
  })
  el.querySelectorAll('.file-item').forEach(item => {
    item.addEventListener('click', () => toggleSelect(item.dataset.path))
  })
  updateBatchBar()
}

function toggleSelect(path) {
  selectedFiles.has(path) ? selectedFiles.delete(path) : selectedFiles.add(path)
  renderFiles()
}

function updateBatchBar() {
  const bar = $('batchBar')
  if (selectedFiles.size > 0) {
    bar.classList.add('show')
    $('batchText').textContent = `已选 ${selectedFiles.size} 个文件`
  } else {
    bar.classList.remove('show')
  }
}

async function handleFileAction(action, filePath) {
  switch(action) {
    case 'transcribe':
      switchView('viewAI')
      await doTranscribe(filePath)
      break
    case 'trim':
      openTrimmer(filePath)
      break
    case 'extract':
      toast('正在提取音频...', '')
      const er = await api.extractAudio(filePath)
      if (er.success) { toast('✅ 音频提取完成', 'success'); loadFiles() }
      else toast(`提取失败: ${er.error}`, 'error')
      break
    case 'finder':
      api.openInFinder(filePath)
      break
    case 'delete':
      if (!confirm(`确定删除 ${filePath.split('/').pop()}？`)) break
      const dr = await api.deleteRecording(filePath)
      if (dr.success) { toast('已删除', 'success'); loadFiles() }
      else toast(`删除失败: ${dr.error}`, 'error')
      break
  }
}

$('searchInput').addEventListener('input', renderFiles)
$('sortSelect').addEventListener('change', renderFiles)

$('batchDeleteBtn').addEventListener('click', async () => {
  if (!selectedFiles.size || !confirm(`确定删除 ${selectedFiles.size} 个文件？`)) return
  for (const p of selectedFiles) await api.deleteRecording(p)
  selectedFiles.clear()
  toast('✅ 已删除', 'success')
  loadFiles()
})

$('batchTranscribeBtn').addEventListener('click', () => {
  const first = [...selectedFiles].find(p => /\.(mp4|mov|m4a)$/i.test(p))
  if (first) { switchView('viewAI'); doTranscribe(first) }
})

$('viewAllBtn').addEventListener('click', () => switchView('viewFiles'))
$('refreshBtn').addEventListener('click', () => { loadRecentFiles(); if ($('viewFiles').classList.contains('active')) loadFiles() })
$('importBtn').addEventListener('click', async () => {
  const p = await api.selectFile()
  if (p) { switchView('viewAI'); doTranscribe(p) }
})

// ══════════════════════════════════════════════════════════════
// AI 转写
// ══════════════════════════════════════════════════════════════

let currentTranscript = null
let currentSegments = []
let currentVideoPath = null

$('importForAIBtn').addEventListener('click', async () => {
  const p = await api.selectFile()
  if (p) doTranscribe(p)
})

async function doTranscribe(filePath) {
  currentVideoPath = filePath
  switchView('viewAI')
  setAiPane('transcript')
  $('transcriptPane').innerHTML = `<div class="ai-placeholder"><div class="spinner"></div>Whisper 转写中，请稍候...</div>`
  $('genSummaryBtn').disabled = true
  $('exportSrtBtn').disabled = true
  $('burnSubBtn').disabled = true

  const res = await api.transcribe(filePath)
  if (!res.success) {
    $('transcriptPane').innerHTML = `<div class="ai-placeholder" style="color:var(--red)">❌ 转写失败: ${res.error}</div>`
    return
  }
  currentTranscript = res.text
  currentSegments   = res.segments || []
  renderTranscript(currentSegments, currentTranscript)
  $('genSummaryBtn').disabled = false
  $('exportSrtBtn').disabled  = !currentSegments.length
  $('burnSubBtn').disabled    = !currentSegments.length
  toast('✅ 转写完成', 'success')
}

function renderTranscript(segs, fullText) {
  if (!segs.length) {
    $('transcriptPane').innerHTML = `<div style="font-size:13px;line-height:1.8;color:var(--text)">${fullText}</div>`
    return
  }
  $('transcriptPane').innerHTML = segs.map(s => `
    <div class="transcript-seg">
      <span class="seg-time">${fmtTime(s.start)}</span>
      <span class="seg-text">${s.text.trim()}</span>
    </div>
  `).join('')
}

// AI Tab 切换
document.querySelectorAll('.ai-tab').forEach(tab => {
  tab.addEventListener('click', () => setAiPane(tab.dataset.pane))
})

function setAiPane(pane) {
  document.querySelectorAll('.ai-tab').forEach(t => t.classList.toggle('active', t.dataset.pane===pane))
  document.querySelectorAll('.ai-pane').forEach(p => p.classList.toggle('active', p.id===pane+'Pane'))
}

$('genSummaryBtn').addEventListener('click', async () => {
  if (!currentTranscript) return
  setAiPane('summary')
  $('summaryPane').innerHTML = `<div class="ai-placeholder"><div class="spinner"></div>Kimi AI 生成纪要中...</div>`
  $('genSummaryBtn').disabled = true
  const res = await api.generateSummary(currentTranscript)
  $('genSummaryBtn').disabled = false
  if (!res.success) {
    $('summaryPane').innerHTML = `<div class="ai-placeholder" style="color:var(--red)">❌ 生成失败: ${res.error}</div>`
    return
  }
  $('summaryPane').innerHTML = `<div class="summary-content">${mdToHtml(res.summary)}</div>`
  toast('✅ 纪要已生成', 'success')
})

$('exportSrtBtn').addEventListener('click', async () => {
  if (!currentVideoPath || !currentSegments.length) return
  const res = await api.exportSubtitles({ videoPath: currentVideoPath, segments: currentSegments })
  if (res.success) { toast('✅ SRT 已导出', 'success'); api.openInFinder(res.srtPath) }
  else toast(`导出失败: ${res.error}`, 'error')
})

$('burnSubBtn').addEventListener('click', async () => {
  if (!currentVideoPath || !currentSegments.length) return
  toast('正在烧录字幕...', '')
  const res = await api.exportSubtitles({ videoPath: currentVideoPath, segments: currentSegments })
  if (res.success) { toast('✅ 字幕烧录完成', 'success'); loadFiles() }
  else toast(`烧录失败: ${res.error}`, 'error')
})

function mdToHtml(md) {
  return md
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^\- (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>.*<\/li>\n?)+/gs, l => `<ul>${l}</ul>`)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n{2,}/g, '<br><br>')
}

// ══════════════════════════════════════════════════════════════
// 视频剪辑器
// ══════════════════════════════════════════════════════════════

let trimVideoPath = null
let trimDuration  = 0
let trimStart     = 0
let trimEnd       = 0
let draggingHandle = null

function openTrimmer(filePath) {
  trimVideoPath = filePath
  // 用 ffprobe 获取时长（这里用默认值，实际应通过 IPC 获取）
  trimDuration  = 300  // 默认 5 分钟，实际需读取
  trimStart     = 0
  trimEnd       = trimDuration
  $('trimmerTitle').textContent = `✂️ ${filePath.split('/').pop()}`
  $('tlLabelTotal').textContent = `总时长 ${fmtTime(trimDuration)}`
  buildFrameStrip()
  updateTrimmer()
  $('trimmerModal').classList.add('show')
}

function buildFrameStrip() {
  const emojis = ['🎬','🖥','💬','📊','🎙','📝','✅','🎞']
  $('frameStrip').innerHTML = emojis.map(e => `<div class="frame-cell">${e}</div>`).join('')
}

function updateTrimmer() {
  const total = trimDuration || 1
  const sp = trimStart / total, ep = trimEnd / total
  $('tlStart').style.left  = (sp * 100) + '%'
  $('tlEnd').style.right   = ((1 - ep) * 100) + '%'
  $('tlSel').style.left    = (sp * 100) + '%'
  $('tlSel').style.width   = ((ep - sp) * 100) + '%'
  $('tlLabelStart').textContent = fmtTime(trimStart)
  $('tlLabelEnd').textContent   = fmtTime(trimEnd)
  $('trimStartInput').value = fmtTime(trimStart)
  $('trimEndInput').value   = fmtTime(trimEnd)
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)) }

$('tlStart').addEventListener('mousedown', e => { draggingHandle = 'start'; e.preventDefault() })
$('tlEnd').addEventListener('mousedown',   e => { draggingHandle = 'end';   e.preventDefault() })

document.addEventListener('mousemove', e => {
  if (!draggingHandle) return
  const rect = $('tlWrap').getBoundingClientRect()
  const pct  = clamp((e.clientX - rect.left) / rect.width, 0, 1)
  const t    = pct * trimDuration
  if (draggingHandle === 'start') trimStart = clamp(t, 0, trimEnd - 1)
  else                             trimEnd   = clamp(t, trimStart + 1, trimDuration)
  updateTrimmer()
})
document.addEventListener('mouseup', () => { draggingHandle = null })

$('trimCancelBtn').addEventListener('click',  () => $('trimmerModal').classList.remove('show'))
$('trimmerClose').addEventListener('click',   () => $('trimmerModal').classList.remove('show'))

$('trimConfirmBtn').addEventListener('click', async () => {
  $('trimmerModal').classList.remove('show')
  toast('正在剪辑...', '')
  const res = await api.trimVideo({
    inputPath: trimVideoPath,
    startSec:  trimStart,
    endSec:    trimEnd,
    reEncode:  $('reEncodeCheck').checked,
  })
  if (res.success) { toast('✅ 剪辑完成', 'success'); loadFiles() }
  else toast(`剪辑失败: ${res.error}`, 'error')
})

// ══════════════════════════════════════════════════════════════
// 初始化
// ══════════════════════════════════════════════════════════════

async function init() {
  await loadRecentFiles()
}

init()
