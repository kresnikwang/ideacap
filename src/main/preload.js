// src/main/preload.js - 预加载脚本（全面升级版）
// 安全地向渲染进程暴露所有 IPC handler
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('ideaCapAPI', {
  // ── 录制控制 ──────────────────────────────────────────────────────────────
  startRecording: (options) => ipcRenderer.invoke('start-recording', options),
  stopRecording: () => ipcRenderer.invoke('stop-recording'),

  // ── 设备枚举 ──────────────────────────────────────────────────────────────
  listScreens: () => ipcRenderer.invoke('list-screens'),
  listWindows: () => ipcRenderer.invoke('list-windows'),
  listAudioDevices: () => ipcRenderer.invoke('list-audio-devices'),
  listCameras: () => ipcRenderer.invoke('list-cameras'),

  // ── 文件操作 ──────────────────────────────────────────────────────────────
  extractAudio: (videoPath) => ipcRenderer.invoke('extract-audio', videoPath),
  trimVideo: (params) => ipcRenderer.invoke('trim-video', params),
  exportWithSubtitles: (params) => ipcRenderer.invoke('export-with-subtitles', params),
  getRecordingsList: () => ipcRenderer.invoke('get-recordings-list'),
  deleteRecording: (filePath) => ipcRenderer.invoke('delete-recording', filePath),
  openInFinder: (filePath) => ipcRenderer.invoke('open-in-finder', filePath),
  getVideoInfo: (filePath) => ipcRenderer.invoke('get-video-info', filePath),

  // ── 转写与纪要 ────────────────────────────────────────────────────────────
  transcribe: (filePath) => ipcRenderer.invoke('transcribe', filePath),
  generateSummary: (transcript) => ipcRenderer.invoke('generate-summary', transcript),

  // ── 文件对话框 ────────────────────────────────────────────────────────────
  selectFile: () => ipcRenderer.invoke('select-file'),
  selectOutputDir: () => ipcRenderer.invoke('select-output-dir'),
  getSaveDir: () => ipcRenderer.invoke('get-save-dir'),

  // ── 分享功能 ──────────────────────────────────────────────────────────────
  shareAirdrop: (filePath) => ipcRenderer.invoke('share-airdrop', filePath),
  uploadGoogleDrive: (params) => ipcRenderer.invoke('upload-google-drive', params),
  uploadDropbox: (params) => ipcRenderer.invoke('upload-dropbox', params),
  uploadOneDrive: (params) => ipcRenderer.invoke('upload-onedrive', params),

  // ── 权限管理 ──────────────────────────────────────────────────────────────
  checkPermissions: () => ipcRenderer.invoke('check-permissions'),
  requestMicrophone: () => ipcRenderer.invoke('request-microphone'),
  requestCamera: () => ipcRenderer.invoke('request-camera'),
})
