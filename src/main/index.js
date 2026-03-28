// src/main/index.js - 主进程入口
'use strict'

const { app, BrowserWindow, ipcMain, dialog, screen, desktopCapturer, shell } = require('electron')
const path  = require('path')
const fs    = require('fs')
const os    = require('os')
require('dotenv').config({ path: path.join(__dirname, '../../.env') })

const Recorder    = require('./recorder')
const Trimmer     = require('./trimmer')
const Transcriber = require('./transcriber')
const Kimi        = require('./kimi')

// ── 保存目录 ──────────────────────────────────────────────────────────────────
const SAVE_DIR = path.join(os.homedir(), 'Movies', 'IdeaCap')
if (!fs.existsSync(SAVE_DIR)) fs.mkdirSync(SAVE_DIR, { recursive: true })

// ── 主窗口 ────────────────────────────────────────────────────────────────────
let mainWin = null

function createWindow() {
  mainWin = new BrowserWindow({
    width:  680,
    height: 780,
    minWidth:  640,
    minHeight: 640,
    titleBarStyle: 'hiddenInset',   // macOS 原生流量灯
    vibrancy: 'under-window',       // 毛玻璃效果
    backgroundColor: '#1c1c1e',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  mainWin.loadFile(path.join(__dirname, '../renderer/index.html'))

  if (process.argv.includes('--dev')) {
    mainWin.webContents.openDevTools({ mode: 'detach' })
  }
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// ══════════════════════════════════════════════════════════════════════════════
// IPC handlers
// ══════════════════════════════════════════════════════════════════════════════

// ── 录制 ──────────────────────────────────────────────────────────────────────
ipcMain.handle('start-recording', async (_, opts) => {
  try {
    const filePath = await Recorder.start(opts, SAVE_DIR)
    return { success: true, path: filePath }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

ipcMain.handle('stop-recording', async () => {
  try {
    const filePath = await Recorder.stop()
    return { success: true, path: filePath }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

// ── 设备枚举 ──────────────────────────────────────────────────────────────────
ipcMain.handle('list-screens', async () => {
  const displays = screen.getAllDisplays()
  return {
    success: true,
    screens: displays.map(d => ({
      id:     d.id,
      label:  `显示器 ${d.id}`,
      width:  d.size.width,
      height: d.size.height,
      isPrimary: d.id === screen.getPrimaryDisplay().id,
    })),
  }
})

ipcMain.handle('list-windows', async () => {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 320, height: 180 },
    })
    return {
      success: true,
      windows: sources
        .filter(s => s.name && s.name !== 'IdeaCap')
        .map(s => ({
          id:        s.id,
          name:      s.name,
          thumbnail: s.thumbnail.toDataURL(),
        })),
    }
  } catch (e) {
    return { success: false, error: e.message, windows: [] }
  }
})

ipcMain.handle('list-cameras', async () => {
  // 渲染进程才能枚举摄像头，这里返回占位，实际由渲染进程调用 navigator.mediaDevices
  return { success: true, cameras: [] }
})

// ── 文件操作 ──────────────────────────────────────────────────────────────────
ipcMain.handle('get-recordings-list', async () => {
  try {
    const files = fs.readdirSync(SAVE_DIR)
      .filter(f => /\.(mp4|mov|m4a)$/i.test(f))
      .map(f => {
        const fp   = path.join(SAVE_DIR, f)
        const stat = fs.statSync(fp)
        return {
          name:  f,
          path:  fp,
          ext:   f.split('.').pop().toLowerCase(),
          size:  stat.size,
          mtime: stat.mtime.toISOString(),
        }
      })
      .sort((a, b) => new Date(b.mtime) - new Date(a.mtime))
    return { success: true, files }
  } catch (e) {
    return { success: false, error: e.message, files: [] }
  }
})

ipcMain.handle('delete-recording', async (_, filePath) => {
  try {
    const result = await shell.trashItem(filePath)
    return { success: true }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

ipcMain.handle('open-in-finder', async (_, filePath) => {
  shell.showItemInFolder(filePath)
  return { success: true }
})

ipcMain.handle('get-save-dir', () => SAVE_DIR)

ipcMain.handle('select-file', async () => {
  const result = await dialog.showOpenDialog(mainWin, {
    properties: ['openFile'],
    filters: [
      { name: '视频 / 音频', extensions: ['mp4', 'mov', 'm4a', 'mp3', 'wav'] },
    ],
  })
  return result.canceled ? null : result.filePaths[0]
})

// ── 音频提取 ──────────────────────────────────────────────────────────────────
ipcMain.handle('extract-audio', async (_, videoPath) => {
  try {
    const outPath = videoPath.replace(/\.(mp4|mov)$/i, '_audio.m4a')
    await Trimmer.extractAudio(videoPath, outPath)
    return { success: true, path: outPath }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

// ── 视频剪辑 ──────────────────────────────────────────────────────────────────
ipcMain.handle('trim-video', async (_, { inputPath, startSec, endSec, reEncode }) => {
  try {
    const ext     = path.extname(inputPath)
    const base    = inputPath.replace(ext, '')
    const outPath = `${base}_trimmed${ext}`
    await Trimmer.trim(inputPath, outPath, startSec, endSec, reEncode)
    return { success: true, path: outPath }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

// ── 字幕导出 ──────────────────────────────────────────────────────────────────
ipcMain.handle('export-with-subtitles', async (_, { videoPath, segments }) => {
  try {
    const srtPath = videoPath.replace(/\.(mp4|mov)$/i, '.srt')
    Trimmer.writeSRT(segments, srtPath)

    const outPath = videoPath.replace(/\.(mp4|mov)$/i, '_subtitled.mp4')
    await Trimmer.burnSubtitles(videoPath, srtPath, outPath)
    return { success: true, path: outPath, srtPath }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

// ── 转写 ──────────────────────────────────────────────────────────────────────
ipcMain.handle('transcribe', async (_, filePath) => {
  try {
    const result = await Transcriber.transcribe(filePath)
    return { success: true, ...result }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

// ── Kimi 纪要 ─────────────────────────────────────────────────────────────────
ipcMain.handle('generate-summary', async (_, transcript) => {
  try {
    const summary = await Kimi.summarize(transcript)
    return { success: true, summary }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

// ── 分享 ──────────────────────────────────────────────────────────────────────
ipcMain.handle('share-airdrop', async (_, filePath) => {
  try {
    // macOS: 通过 NSSharingService 打开 AirDrop
    const { execFile } = require('child_process')
    execFile('osascript', [
      '-e', `tell application "Finder" to open POSIX file "${filePath}"`,
    ])
    shell.showItemInFolder(filePath)
    return { success: true }
  } catch (e) {
    return { success: false, error: e.message }
  }
})
