// src/main/recorder.js - 录制核心（ffmpeg）
'use strict'

const { execFile, spawn } = require('child_process')
const path  = require('path')
const fs    = require('fs')

// ffmpeg 路径（macOS 上用 PATH 里的，或 Homebrew 的）
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg'

// 分辨率预设
const QUALITY = {
  '360p':  { vf: 'scale=640:360',   crf: 30 },
  '480p':  { vf: 'scale=854:480',   crf: 28 },
  '720p':  { vf: 'scale=1280:720',  crf: 26 },
  '1080p': { vf: null,               crf: 23 },  // 原始分辨率
  '4k':    { vf: 'scale=3840:2160', crf: 18 },
  '5k':    { vf: 'scale=5120:2880', crf: 16 },
}

let ffmpegProc  = null   // 当前 ffmpeg 进程
let currentPath = null   // 当前输出文件路径

/**
 * 开始录制
 * @param {Object} opts
 *   mode: 'fullscreen' | 'area' | 'window'
 *   screenIndex: number (默认 0)
 *   area: { x, y, width, height }  (area 模式)
 *   windowId: string                (window 模式，sourceId)
 *   micDevice: string | null
 *   sysAudio: boolean
 *   fps: 30 | 60
 *   quality: '360p'|'480p'|'720p'|'1080p'|'4k'|'5k'
 *   format: 'mp4' | 'mov'
 * @param {string} saveDir
 */
async function start(opts, saveDir) {
  if (ffmpegProc) throw new Error('已有录制在进行中')

  const {
    mode        = 'fullscreen',
    screenIndex = 0,
    area        = null,
    micDevice   = null,
    sysAudio    = false,
    fps         = 30,
    quality     = '1080p',
    format      = 'mp4',
  } = opts

  const q    = QUALITY[quality] || QUALITY['1080p']
  const ts   = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const ext  = format === 'mov' ? 'mov' : 'mp4'
  const fileName = `IdeaCap_${ts}.${ext}`
  const outPath  = path.join(saveDir, fileName)
  currentPath    = outPath

  // ── 构建 ffmpeg 参数 ────────────────────────────────────────────────────────
  const args = []

  // --- 视频输入：avfoundation ---
  // macOS 屏幕捕捉：device index 为屏幕编号
  // area 模式：用 crop filter 裁剪
  // window 模式：同样先录全屏再 crop（ScreenCaptureKit 在 Electron 里通过 desktopCapturer 做）

  let videoInput  = `${screenIndex}`   // avfoundation 屏幕 index
  let cropFilter  = null

  if (mode === 'area' && area) {
    // 偶数化宽高（h264 要求）
    const w = Math.floor(area.width  / 2) * 2
    const h = Math.floor(area.height / 2) * 2
    cropFilter = `crop=${w}:${h}:${area.x}:${area.y}`
  }

  // 视频输入
  args.push(
    '-f', 'avfoundation',
    '-capture_cursor', '1',
    '-capture_mouse_clicks', '1',
    '-framerate', String(fps),
    '-i', micDevice != null
      ? `${videoInput}:${micDevice}`   // 屏幕:麦克风
      : `${videoInput}:none`,
  )

  // 系统声音（macOS 14+ ScreenCaptureKit，或 BlackHole virtual device）
  if (sysAudio) {
    // BlackHole 通常在 avfoundation 里作为额外音频设备
    args.push(
      '-f', 'avfoundation',
      '-i', 'BlackHole 2ch',           // 用户需安装 BlackHole
    )
  }

  // ── 视频编码参数 ────────────────────────────────────────────────────────────
  const filters = []
  if (cropFilter) filters.push(cropFilter)
  if (q.vf)       filters.push(q.vf)

  args.push(
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-crf', String(q.crf),
    '-pix_fmt', 'yuv420p',
  )

  if (filters.length > 0) {
    args.push('-vf', filters.join(','))
  }

  // ── 音频编码 ─────────────────────────────────────────────────────────────────
  if (micDevice != null || sysAudio) {
    args.push('-c:a', 'aac', '-b:a', '128k')
  } else {
    args.push('-an')   // 无音频
  }

  // ── 输出格式 ─────────────────────────────────────────────────────────────────
  if (ext === 'mov') {
    args.push('-f', 'mov')
  } else {
    args.push('-f', 'mp4', '-movflags', '+faststart')
  }

  args.push('-y', outPath)

  // ── 启动 ffmpeg ──────────────────────────────────────────────────────────────
  return new Promise((resolve, reject) => {
    ffmpegProc = spawn(FFMPEG, args, { stdio: ['pipe', 'pipe', 'pipe'] })

    let started = false
    let errBuf  = ''

    ffmpegProc.stderr.on('data', chunk => {
      const text = chunk.toString()
      errBuf += text
      // ffmpeg 开始写帧时输出 "frame="
      if (!started && text.includes('frame=')) {
        started = true
        resolve(outPath)
      }
    })

    ffmpegProc.on('error', err => {
      ffmpegProc = null
      if (!started) reject(new Error(`ffmpeg 启动失败: ${err.message}`))
    })

    ffmpegProc.on('close', code => {
      ffmpegProc = null
      if (!started) {
        reject(new Error(`ffmpeg 退出 (${code}): ${errBuf.slice(-500)}`))
      }
    })

    // 5 秒超时（ffmpeg 启动但没有 frame= 输出）
    setTimeout(() => {
      if (!started) resolve(outPath)
    }, 5000)
  })
}

/**
 * 停止录制（向 ffmpeg 发送 q 退出）
 */
function stop() {
  return new Promise((resolve, reject) => {
    if (!ffmpegProc) {
      resolve(currentPath)
      return
    }
    const p = currentPath
    ffmpegProc.stdin.write('q')   // ffmpeg 收到 q 优雅退出
    ffmpegProc.on('close', () => resolve(p))
    ffmpegProc.on('error', reject)
    // 3 秒后强制 kill
    setTimeout(() => {
      if (ffmpegProc) {
        ffmpegProc.kill('SIGKILL')
        ffmpegProc = null
        resolve(p)
      }
    }, 3000)
  })
}

module.exports = { start, stop }
