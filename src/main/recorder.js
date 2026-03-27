// src/main/recorder.js - 录屏模块（全面升级版）
// 支持：全屏/区域/窗口录制、PIP摄像头叠加、双轨音频、5K/60fps、音频提取
const { spawn } = require('child_process')
const { desktopCapturer, screen } = require('electron')
const os = require('os')
const path = require('path')
const fs = require('fs')

// ── 录制模式枚举 ────────────────────────────────────────────────────────────
const RecordMode = {
  FULLSCREEN: 'fullscreen', // 全屏录制
  AREA: 'area',             // 区域录制
  WINDOW: 'window',         // 窗口录制
}

// ── 质量预设（分辨率 → ffmpeg 参数） ────────────────────────────────────────
// crf: 数值越低画质越高（0=无损，51=最低），文件也越大
const QualityPreset = {
  '360p':  { width: 640,  height: 360,  crf: 30 },
  '480p':  { width: 854,  height: 480,  crf: 28 },
  '720p':  { width: 1280, height: 720,  crf: 26 },
  '1080p': { width: 1920, height: 1080, crf: 23 },
  '4k':    { width: 3840, height: 2160, crf: 18 },
  '5k':    { width: 5120, height: 2880, crf: 16 },
}

// ── 模块状态 ────────────────────────────────────────────────────────────────
let ffmpegProcess = null
let currentOutputPath = null
let currentMode = RecordMode.FULLSCREEN

/**
 * 获取所有显示器列表（通过 Electron screen API）
 * 返回格式：[{ id, name, width, height, x, y, scaleFactor, primary }]
 */
function listScreens() {
  const displays = screen.getAllDisplays()
  return displays.map((d, i) => ({
    id: d.id,
    name: `显示器 ${i + 1}${d.primary ? '（主屏）' : ''}`,
    width: d.bounds.width,
    height: d.bounds.height,
    x: d.bounds.x,
    y: d.bounds.y,
    scaleFactor: d.scaleFactor,
    primary: !!d.primary,
  }))
}

/**
 * 获取窗口列表（通过 Electron desktopCapturer API）
 * 返回格式：[{ id, name, thumbnail }]
 */
async function listWindows() {
  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 320, height: 180 },
    fetchWindowIcons: true,
  })
  return sources.map(s => ({
    id: s.id,
    name: s.name,
    // thumbnail 是 NativeImage，转成 dataURL 便于前端展示
    thumbnail: s.thumbnail.toDataURL(),
    appIcon: s.appIcon ? s.appIcon.toDataURL() : null,
  }))
}

/**
 * 从 desktopCapturer 获取屏幕源列表（用于屏幕录制源选择）
 */
async function listScreenSources() {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 320, height: 180 },
  })
  return sources.map(s => ({
    id: s.id,
    name: s.name,
    thumbnail: s.thumbnail.toDataURL(),
    display_id: s.display_id,
  }))
}

/**
 * 构建 ffmpeg 全屏录制参数（macOS avfoundation）
 */
function buildFullscreenArgs(outputPath, options = {}) {
  const platform = os.platform()
  const fps = options.fps || 30
  const screenDevice = options.screenIndex || '1'
  const micDevice = options.micDevice !== undefined ? options.micDevice : '0'
  const format = options.format || 'mp4'
  const quality = QualityPreset[options.quality] || QualityPreset['1080p']

  // 视频编码参数
  const videoCodecArgs = format === 'mov'
    ? ['-vcodec', 'prores_ks', '-profile:v', '3']
    : ['-vcodec', 'libx264', '-preset', 'ultrafast', '-crf', String(quality.crf), '-pix_fmt', 'yuv420p']

  if (platform === 'darwin') {
    // macOS：使用 avfoundation
    const args = [
      '-f', 'avfoundation',
      '-framerate', String(fps),
      '-capture_cursor', '1',
      '-capture_mouse_clicks', '1',
    ]

    if (options.sysAudio && options.micDevice !== undefined) {
      // 双轨：系统音 + 麦克风，使用 Aggregate Device 或分别采集后混合
      // 这里通过 avfoundation 组合 audio device index
      const sysDevice = options.sysDevice || '1' // BlackHole 或 ScreenCaptureKit 设备
      args.push('-i', `${screenDevice}:${sysDevice}`)
      args.push('-f', 'avfoundation', '-i', `:${micDevice}`)
      args.push(...videoCodecArgs)
      args.push('-filter_complex', '[1:a][0:a]amix=inputs=2:duration=shortest[aout]', '-map', '0:v', '-map', '[aout]')
    } else if (options.micDevice !== undefined) {
      // 仅麦克风
      args.push('-i', `${screenDevice}:${micDevice}`)
      args.push(...videoCodecArgs)
    } else {
      // 无音频
      args.push('-i', `${screenDevice}:none`)
      args.push(...videoCodecArgs, '-an')
    }

    args.push('-acodec', 'aac', '-b:a', '192k')
    args.push(outputPath)
    return args
  } else {
    // Linux 开发环境：x11grab + pulseaudio
    const display = process.env.DISPLAY || ':0'
    const args = [
      '-f', 'x11grab',
      '-framerate', String(fps),
      '-i', `${display}+0,0`,
      '-f', 'pulse', '-i', 'default',
      ...videoCodecArgs,
      '-acodec', 'aac',
      outputPath,
    ]
    return args
  }
}

/**
 * 构建区域录制参数（macOS）
 * @param {number} x - 区域左上角 X（逻辑像素）
 * @param {number} y - 区域左上角 Y（逻辑像素）
 * @param {number} width - 宽度
 * @param {number} height - 高度
 * @param {object} options - 其余选项
 */
function buildAreaArgs(x, y, width, height, outputPath, options = {}) {
  const platform = os.platform()
  const fps = options.fps || 30
  const format = options.format || 'mp4'
  const quality = QualityPreset[options.quality] || QualityPreset['1080p']
  const micDevice = options.micDevice !== undefined ? options.micDevice : '0'

  const videoCodecArgs = format === 'mov'
    ? ['-vcodec', 'prores_ks', '-profile:v', '3']
    : ['-vcodec', 'libx264', '-preset', 'ultrafast', '-crf', String(quality.crf), '-pix_fmt', 'yuv420p']

  if (platform === 'darwin') {
    // macOS 区域录制：先录全屏，再用 crop filter 裁剪
    const screenDevice = options.screenIndex || '1'
    const args = [
      '-f', 'avfoundation',
      '-framerate', String(fps),
      '-capture_cursor', '1',
      '-i', `${screenDevice}:${micDevice}`,
      ...videoCodecArgs,
      // crop=w:h:x:y
      '-vf', `crop=${width}:${height}:${x}:${y}`,
      '-acodec', 'aac', '-b:a', '192k',
      outputPath,
    ]
    return args
  } else {
    const display = process.env.DISPLAY || ':0'
    return [
      '-f', 'x11grab',
      '-framerate', String(fps),
      '-video_size', `${width}x${height}`,
      '-i', `${display}+${x},${y}`,
      '-f', 'pulse', '-i', 'default',
      ...videoCodecArgs,
      '-acodec', 'aac',
      outputPath,
    ]
  }
}

/**
 * 构建窗口录制参数
 * 注意：macOS 下 avfoundation 无法单独录制指定窗口，
 * 实际上通过 desktopCapturer 在渲染进程捕获 MediaStream，
 * 这里提供一个 fallback：录全屏 + crop 到窗口区域
 * 真正的窗口录制在渲染进程通过 MediaRecorder API 实现
 */
function buildWindowArgs(windowBounds, outputPath, options = {}) {
  // windowBounds: { x, y, width, height }
  return buildAreaArgs(
    windowBounds.x,
    windowBounds.y,
    windowBounds.width,
    windowBounds.height,
    outputPath,
    options,
  )
}

/**
 * 启动摄像头叠加（PIP）
 * 通过 ffmpeg 将摄像头视频合成到主录制流中
 * 实现方式：主进程生成带 PIP 水印的 ffmpeg overlay 滤镜
 *
 * @param {string} mainPath - 主录制流临时文件
 * @param {string} outputPath - 最终输出文件
 * @param {object} pipOptions - PIP 配置
 */
async function mergePipOverlay(mainPath, webcamPath, outputPath, pipOptions = {}) {
  return new Promise((resolve, reject) => {
    const position = pipOptions.position || 'br' // tl/tr/bl/br
    const size = pipOptions.size || 200 // px
    const borderWidth = pipOptions.borderWidth || 3
    const borderColor = (pipOptions.borderColor || '#ffffff').replace('#', '0x')
    const shadow = pipOptions.shadow !== false

    // 位置映射到 overlay 偏移量
    const posMap = {
      tl: `${borderWidth}:${borderWidth}`,
      tr: `W-w-${borderWidth}:${borderWidth}`,
      bl: `${borderWidth}:H-h-${borderWidth}`,
      br: `W-w-${borderWidth}:H-h-${borderWidth}`,
    }
    const overlayPos = posMap[position] || posMap.br

    // 构建滤镜：将摄像头缩放 + 加边框 + 叠加
    let filterComplex = `[1:v]scale=${size}:${size}:force_original_aspect_ratio=decrease`
    if (shadow) {
      filterComplex += `,pad=${size + borderWidth * 2}:${size + borderWidth * 2}:${borderWidth}:${borderWidth}:color=${borderColor}`
    }
    filterComplex += `[pip];[0:v][pip]overlay=${overlayPos}`

    const args = [
      '-i', mainPath,    // 主视频
      '-i', webcamPath,  // 摄像头视频
      '-filter_complex', filterComplex,
      '-codec:v', 'libx264',
      '-preset', 'medium',
      '-crf', '22',
      '-codec:a', 'copy',
      '-y', outputPath,
    ]

    const proc = spawn('ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe'] })
    proc.on('close', code => {
      if (code === 0) resolve(outputPath)
      else reject(new Error(`PIP 合成失败，退出码: ${code}`))
    })
    proc.on('error', reject)
  })
}

/**
 * 开始录制（统一入口）
 * @param {string} outputPath - 输出文件路径
 * @param {object} options - 录制选项
 *   mode: 'fullscreen' | 'area' | 'window'
 *   screenIndex: 显示器索引（avfoundation 设备号）
 *   micDevice: 麦克风设备号
 *   sysDevice: 系统音设备号（需要 BlackHole 等）
 *   sysAudio: 是否录制系统声音
 *   fps: 帧率（30/60）
 *   quality: '1080p'|'2k'|'4k'|'5k'
 *   format: 'mp4'|'mov'
 *   area: { x, y, width, height }（区域录制时）
 *   windowBounds: { x, y, width, height }（窗口录制时）
 */
async function startRecording(outputPath, options = {}) {
  if (ffmpegProcess) {
    throw new Error('已有录制任务在进行中')
  }

  currentOutputPath = outputPath
  currentMode = options.mode || RecordMode.FULLSCREEN

  let ffmpegArgs

  switch (currentMode) {
    case RecordMode.AREA:
      if (!options.area) throw new Error('区域录制需要提供 area 参数')
      ffmpegArgs = buildAreaArgs(
        options.area.x,
        options.area.y,
        options.area.width,
        options.area.height,
        outputPath,
        options,
      )
      break
    case RecordMode.WINDOW:
      if (!options.windowBounds) throw new Error('窗口录制需要提供 windowBounds 参数')
      ffmpegArgs = buildWindowArgs(options.windowBounds, outputPath, options)
      break
    case RecordMode.FULLSCREEN:
    default:
      ffmpegArgs = buildFullscreenArgs(outputPath, options)
      break
  }

  return new Promise((resolve, reject) => {
    console.log('[recorder] 启动 ffmpeg:', 'ffmpeg', ffmpegArgs.join(' '))

    ffmpegProcess = spawn('ffmpeg', ffmpegArgs, {
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    let startError = ''
    ffmpegProcess.stderr.on('data', (data) => {
      const log = data.toString()
      if (log.toLowerCase().includes('error') || log.toLowerCase().includes('no such')) {
        startError += log
        console.error('[ffmpeg]', log.trim())
      }
    })

    ffmpegProcess.on('error', (err) => {
      ffmpegProcess = null
      reject(new Error(`ffmpeg 启动失败: ${err.message}。请确认已安装 ffmpeg。`))
    })

    // 等待 1.5 秒确认启动
    setTimeout(() => {
      if (ffmpegProcess && !ffmpegProcess.killed) {
        resolve({ pid: ffmpegProcess.pid })
      } else {
        reject(new Error(`ffmpeg 启动异常: ${startError}`))
      }
    }, 1500)
  })
}

/**
 * 停止录制
 * @returns {string} 录制文件路径
 */
async function stopRecording() {
  if (!ffmpegProcess) {
    throw new Error('没有正在进行的录制')
  }

  return new Promise((resolve, reject) => {
    const savedPath = currentOutputPath

    ffmpegProcess.on('close', (code) => {
      ffmpegProcess = null
      currentOutputPath = null
      // ffmpeg 被信号终止退出码是 255，属于正常
      if (code === 0 || code === 255) {
        resolve(savedPath)
      } else {
        reject(new Error(`ffmpeg 异常退出，退出码: ${code}`))
      }
    })

    // 发送 q 键让 ffmpeg 优雅退出（写入文件尾部信息）
    try {
      ffmpegProcess.stdin.write('q')
      ffmpegProcess.stdin.end()
    } catch (e) {
      // 可能已经关闭
      ffmpegProcess.kill('SIGINT')
    }
  })
}

/**
 * 提取视频中的音频为 M4A 格式
 * @param {string} videoPath - 视频文件路径
 * @param {string} outputPath - 输出 M4A 路径
 */
async function extractAudio(videoPath, outputPath) {
  return new Promise((resolve, reject) => {
    console.log('[recorder] 提取音频:', videoPath, '->', outputPath)

    const args = [
      '-i', videoPath,
      '-vn',                // 不包含视频
      '-acodec', 'aac',
      '-b:a', '192k',
      '-y',
      outputPath,
    ]

    const proc = spawn('ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe'] })

    let errLog = ''
    proc.stderr.on('data', d => { errLog += d.toString() })

    proc.on('close', code => {
      if (code === 0) resolve(outputPath)
      else reject(new Error(`音频提取失败（code=${code}）: ${errLog.slice(-300)}`))
    })
    proc.on('error', reject)
  })
}

/**
 * 获取视频文件的时长（秒）
 * @param {string} filePath
 */
async function getVideoDuration(filePath) {
  return new Promise((resolve, reject) => {
    const args = [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath,
    ]
    const proc = spawn('ffprobe', args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    proc.stdout.on('data', d => { out += d.toString() })
    proc.on('close', code => {
      if (code === 0) {
        resolve(parseFloat(out.trim()) || 0)
      } else {
        resolve(0)
      }
    })
    proc.on('error', () => resolve(0))
  })
}

/**
 * 判断录制是否进行中
 */
function isRecording() {
  return ffmpegProcess !== null
}

module.exports = {
  RecordMode,
  QualityPreset,
  listScreens,
  listWindows,
  listScreenSources,
  startRecording,
  stopRecording,
  extractAudio,
  mergePipOverlay,
  getVideoDuration,
  isRecording,
}
