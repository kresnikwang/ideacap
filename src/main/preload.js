// src/main/preload.js - IPC 桥接（contextBridge）
'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('api', {
  // ── 录制 ──────────────────────────────────────────────────────────────────
  startRecording:  opts     => ipcRenderer.invoke('start-recording', opts),
  stopRecording:   ()       => ipcRenderer.invoke('stop-recording'),

  // ── 设备 ──────────────────────────────────────────────────────────────────
  listScreens:     ()       => ipcRenderer.invoke('list-screens'),
  listWindows:     ()       => ipcRenderer.invoke('list-windows'),

  // ── 文件管理 ──────────────────────────────────────────────────────────────
  getRecordings:   ()       => ipcRenderer.invoke('get-recordings-list'),
  deleteRecording: p        => ipcRenderer.invoke('delete-recording', p),
  openInFinder:    p        => ipcRenderer.invoke('open-in-finder', p),
  getSaveDir:      ()       => ipcRenderer.invoke('get-save-dir'),
  selectFile:      ()       => ipcRenderer.invoke('select-file'),

  // ── 音视频处理 ────────────────────────────────────────────────────────────
  extractAudio:    p        => ipcRenderer.invoke('extract-audio', p),
  trimVideo:       params   => ipcRenderer.invoke('trim-video', params),
  exportSubtitles: params   => ipcRenderer.invoke('export-with-subtitles', params),

  // ── AI ────────────────────────────────────────────────────────────────────
  transcribe:      p        => ipcRenderer.invoke('transcribe', p),
  generateSummary: text     => ipcRenderer.invoke('generate-summary', text),

  // ── 分享 ──────────────────────────────────────────────────────────────────
  shareAirdrop:    p        => ipcRenderer.invoke('share-airdrop', p),
})
