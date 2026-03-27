// src/main/index.js - Electron 主进程入口（全面升级版）
const { app, BrowserWindow, ipcMain, dialog, shell, screen, desktopCapturer } = require('electron')
const path = require('path')
const fs = require('fs')
require('dotenv').config({ path: path.join(__dirname, '../../.env') })

const { startRecording, stopRecording, extractAudio, listScreens, listWindows, isRecording } = require('./recorder')
const { transcribeAudio } = require('./transcriber')
const { generateSummary } = require('./kimi')
const { trimVideo, exportWithSubtitles, generateSRT, getVideoInfo } = require('./trimmer')
const { shareViaAirDrop, uploadToGoogleDrive, uploadToDropbox, uploadToOneDrive } = require('./sharing')

// ── 录制文件保存目录 ─────────────────────────────────────────────────────────
let SAVE_DIR = null

function getSaveDir() {
  if (!SAVE_DIR) {
    SAVE_DIR = path.join(app.getPath('documents'), 'IdeaCap')
  }
  return SAVE_DIR
}

function ensureSaveDir() {
  const dir = getSaveDir()
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  return dir
}

// ── 主窗口 ───────────────────────────────────────────────────────────────────
let mainWindow = null

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 900,
    minHeight: 640,
    titleBarStyle: 'hiddenInset', // macOS 原生标题栏风格
    backgroundColor: '#1c1c1e',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // 允许渲染进程访问媒体设备（摄像头/麦克风）
      webSecurity: true,
    },
  })

  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))

  // 开发模式下打开 DevTools
  if (process.env.NODE_ENV === 'development' || process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

// ── IPC：录制控制 ─────────────────────────────────────────────────────────────

// 开始录制
ipcMain.handle('start-recording', async (event, options = {}) => {
  try {
    ensureSaveDir()
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const ext = options.format === 'mov' ? 'mov' : 'mp4'
    const outputPath = path.join(getSaveDir(), `recording-${timestamp}.${ext}`)
    await startRecording(outputPath, options)
    return { success: true, path: outputPath }
  } catch (err) {
    console.error('录制启动失败:', err)
    return { success: false, error: err.message }
  }
})

// 停止录制
ipcMain.handle('stop-recording', async () => {
  try {
    const filePath = await stopRecording()
    return { success: true, path: filePath }
  } catch (err) {
    console.error('停止录制失败:', err)
    return { success: false, error: err.message }
  }
})

// ── IPC：设备枚举 ──────────────────────────────────────────────────────────

// 列出所有显示器
ipcMain.handle('list-screens', async () => {
  try {
    const screens = listScreens()
    return { success: true, screens }
  } catch (err) {
    return { success: false, error: err.message, screens: [] }
  }
})

// 列出应用窗口（用于窗口录制选择）
ipcMain.handle('list-windows', async () => {
  try {
    const windows = await listWindows()
    return { success: true, windows }
  } catch (err) {
    return { success: false, error: err.message, windows: [] }
  }
})

// 列出音频设备（由渲染进程通过 navigator.mediaDevices 获取，这里提供 mock 结构）
// 实际音频设备枚举在渲染进程中通过 navigator.mediaDevices.enumerateDevices() 完成
ipcMain.handle('list-audio-devices', async () => {
  // macOS avfoundation 音频设备需要通过 ffmpeg -list_devices 获取
  // 这里返回常用默认配置
  const { exec } = require('child_process')
  return new Promise((resolve) => {
    exec('ffmpeg -f avfoundation -list_devices true -i "" 2>&1', (err, stdout, stderr) => {
      const output = (stdout || '') + (stderr || '')
      const audioDevices = []
      const audioSection = output.split('AVFoundation audio devices:')[1] || ''
      const lines = audioSection.split('\n')

      for (const line of lines) {
        // 格式示例：[AVFoundation indev @ 0x...] [0] Built-in Microphone
        const match = line.match(/\[(\d+)\] (.+)/)
        if (match) {
          audioDevices.push({
            id: match[1],
            name: match[2].trim(),
            type: 'audio',
          })
        }
      }

      // 兜底：至少提供默认麦克风
      if (audioDevices.length === 0) {
        audioDevices.push({ id: '0', name: '内建麦克风（默认）', type: 'audio' })
      }

      resolve({ success: true, devices: audioDevices })
    })
  })
})

// 列出摄像头设备（通过 ffmpeg avfoundation）
ipcMain.handle('list-cameras', async () => {
  const { exec } = require('child_process')
  return new Promise((resolve) => {
    exec('ffmpeg -f avfoundation -list_devices true -i "" 2>&1', (err, stdout, stderr) => {
      const output = (stdout || '') + (stderr || '')
      const cameras = []
      const videoSection = output.split('AVFoundation video devices:')[1] || ''
      const audioSection = videoSection.split('AVFoundation audio devices:')[0] || ''
      const lines = audioSection.split('\n')

      for (const line of lines) {
        const match = line.match(/\[(\d+)\] (.+)/)
        if (match) {
          cameras.push({
            id: match[1],
            name: match[2].trim(),
          })
        }
      }

      if (cameras.length === 0) {
        cameras.push({ id: '0', name: '内建摄像头（默认）' })
      }

      resolve({ success: true, cameras })
    })
  })
})

// ── IPC：文件操作 ──────────────────────────────────────────────────────────

// 提取音频
ipcMain.handle('extract-audio', async (event, videoPath) => {
  try {
    if (!fs.existsSync(videoPath)) {
      return { success: false, error: '文件不存在' }
    }
    const outputPath = videoPath.replace(/\.(mp4|mov|mkv)$/, '') + '_audio.m4a'
    await extractAudio(videoPath, outputPath)
    return { success: true, path: outputPath }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

// 视频剪辑
ipcMain.handle('trim-video', async (event, { inputPath, startSec, endSec, reEncode }) => {
  try {
    if (!fs.existsSync(inputPath)) {
      return { success: false, error: '文件不存在' }
    }
    const ext = path.extname(inputPath)
    const base = inputPath.slice(0, -ext.length)
    const outputPath = `${base}_trimmed${ext}`
    await trimVideo(inputPath, outputPath, startSec || 0, endSec || -1, reEncode || false)
    return { success: true, path: outputPath }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

// 嵌入字幕导出
ipcMain.handle('export-with-subtitles', async (event, { videoPath, segments, subtitleStyle }) => {
  try {
    if (!fs.existsSync(videoPath)) {
      return { success: false, error: '视频文件不存在' }
    }
    if (!segments || segments.length === 0) {
      return { success: false, error: '无字幕数据' }
    }

    // 先生成 SRT 文件
    const srtPath = videoPath.replace(/\.(mp4|mov)$/, '') + '.srt'
    await generateSRT(segments, srtPath)

    // 再嵌入字幕
    const ext = path.extname(videoPath)
    const base = videoPath.slice(0, -ext.length)
    const outputPath = `${base}_subtitled${ext}`
    await exportWithSubtitles(videoPath, srtPath, outputPath, subtitleStyle || {})

    return { success: true, path: outputPath, srtPath }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

// 获取录制文件列表
ipcMain.handle('get-recordings-list', async () => {
  try {
    const dir = ensureSaveDir()
    const files = fs.readdirSync(dir)
      .filter(f => /\.(mp4|mov|m4a|mkv)$/.test(f))
      .map(f => {
        const fullPath = path.join(dir, f)
        const stats = fs.statSync(fullPath)
        return {
          name: f,
          path: fullPath,
          size: stats.size,
          mtime: stats.mtime.toISOString(),
          ext: path.extname(f).slice(1),
        }
      })
      .sort((a, b) => new Date(b.mtime) - new Date(a.mtime)) // 最新在前

    return { success: true, files }
  } catch (err) {
    return { success: false, error: err.message, files: [] }
  }
})

// 删除录制文件
ipcMain.handle('delete-recording', async (event, filePath) => {
  try {
    // 安全检查：只允许删除 SAVE_DIR 内的文件
    const saveDir = getSaveDir()
    if (!filePath.startsWith(saveDir)) {
      return { success: false, error: '不允许删除该路径的文件' }
    }
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath)
    }
    // 同时删除关联的 SRT 文件
    const srtPath = filePath.replace(/\.(mp4|mov)$/, '.srt')
    if (fs.existsSync(srtPath)) {
      fs.unlinkSync(srtPath)
    }
    return { success: true }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

// 在 Finder 中显示文件
ipcMain.handle('open-in-finder', async (event, filePath) => {
  try {
    shell.showItemInFolder(filePath)
    return { success: true }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

// 获取视频信息（时长、分辨率等）
ipcMain.handle('get-video-info', async (event, filePath) => {
  try {
    const info = await getVideoInfo(filePath)
    return { success: true, ...info }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

// ── IPC：转写与纪要 ────────────────────────────────────────────────────────

// 转写音频
ipcMain.handle('transcribe', async (event, filePath) => {
  try {
    const result = await transcribeAudio(filePath)
    return { success: true, ...result }
  } catch (err) {
    console.error('转写失败:', err)
    return { success: false, error: err.message }
  }
})

// 生成会议纪要
ipcMain.handle('generate-summary', async (event, transcript) => {
  try {
    const summary = await generateSummary(transcript)
    return { success: true, summary }
  } catch (err) {
    console.error('生成纪要失败:', err)
    return { success: false, error: err.message }
  }
})

// ── IPC：文件选择 ──────────────────────────────────────────────────────────

// 选择文件（用于导入已有录音）
ipcMain.handle('select-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [
      { name: '音视频文件', extensions: ['mp4', 'mp3', 'wav', 'm4a', 'mov', 'mkv'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  })
  return result.filePaths[0] || null
})

// 选择输出目录
ipcMain.handle('select-output-dir', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
    defaultPath: getSaveDir(),
  })
  if (!result.canceled && result.filePaths.length > 0) {
    SAVE_DIR = result.filePaths[0]
    return { success: true, dir: SAVE_DIR }
  }
  return { success: false }
})

// 获取保存目录
ipcMain.handle('get-save-dir', () => getSaveDir())

// ── IPC：分享功能 ──────────────────────────────────────────────────────────

// AirDrop 分享
ipcMain.handle('share-airdrop', async (event, filePath) => {
  try {
    const result = await shareViaAirDrop(filePath)
    return result
  } catch (err) {
    return { success: false, error: err.message }
  }
})

// Google Drive 上传
ipcMain.handle('upload-google-drive', async (event, { filePath, accessToken, metadata }) => {
  try {
    const result = await uploadToGoogleDrive(filePath, accessToken, metadata || {})
    return result
  } catch (err) {
    return { success: false, error: err.message }
  }
})

// Dropbox 上传
ipcMain.handle('upload-dropbox', async (event, { filePath, accessToken, destPath }) => {
  try {
    const result = await uploadToDropbox(filePath, accessToken, destPath)
    return result
  } catch (err) {
    return { success: false, error: err.message }
  }
})

// OneDrive 上传
ipcMain.handle('upload-onedrive', async (event, { filePath, accessToken, destPath }) => {
  try {
    const result = await uploadToOneDrive(filePath, accessToken, destPath)
    return result
  } catch (err) {
    return { success: false, error: err.message }
  }
})

// ── IPC：权限请求 ──────────────────────────────────────────────────────────

// 请求屏幕录制权限（macOS 14+）
ipcMain.handle('check-permissions', async () => {
  if (process.platform !== 'darwin') {
    return { screen: true, microphone: true, camera: true }
  }
  try {
    const { systemPreferences } = require('electron')
    const micStatus = systemPreferences.getMediaAccessStatus('microphone')
    const camStatus = systemPreferences.getMediaAccessStatus('camera')
    // 屏幕录制权限需要尝试获取才能知道
    return {
      microphone: micStatus === 'granted',
      camera: camStatus === 'granted',
      screen: true, // 实际检查通过录制时是否成功来判断
    }
  } catch (e) {
    return { screen: true, microphone: true, camera: true }
  }
})

// 请求麦克风权限
ipcMain.handle('request-microphone', async () => {
  if (process.platform !== 'darwin') return { success: true }
  try {
    const { systemPreferences } = require('electron')
    const granted = await systemPreferences.askForMediaAccess('microphone')
    return { success: granted }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

// 请求摄像头权限
ipcMain.handle('request-camera', async () => {
  if (process.platform !== 'darwin') return { success: true }
  try {
    const { systemPreferences } = require('electron')
    const granted = await systemPreferences.askForMediaAccess('camera')
    return { success: granted }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

// ── 应用生命周期 ─────────────────────────────────────────────────────────────

app.whenReady().then(() => {
  ensureSaveDir()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// 退出前确保停止录制
app.on('before-quit', async () => {
  if (isRecording()) {
    try { await stopRecording() } catch (e) { /* ignore */ }
  }
})
