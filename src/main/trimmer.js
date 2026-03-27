// src/main/trimmer.js - 视频剪辑与字幕嵌入模块
// 使用 ffmpeg 实现无损剪辑和 SRT 字幕烧录
const { spawn } = require('child_process')
const path = require('path')

/**
 * 无损剪辑视频（精确剪掉首尾多余片段）
 * 使用 -ss/-to 参数 + -c copy 实现真正无损（基于关键帧）
 * 如需帧精确，去掉 -c copy 改用 libx264 重编码（较慢）
 *
 * @param {string} inputPath  - 输入视频路径
 * @param {string} outputPath - 输出视频路径
 * @param {number} startSec   - 开始时间（秒）
 * @param {number} endSec     - 结束时间（秒，-1 表示到结尾）
 * @param {boolean} reEncode  - 是否重新编码（帧精确，默认 false）
 * @returns {Promise<string>} 输出文件路径
 */
async function trimVideo(inputPath, outputPath, startSec, endSec, reEncode = false) {
  return new Promise((resolve, reject) => {
    console.log(`[trimmer] 剪辑: ${startSec}s - ${endSec === -1 ? 'end' : endSec + 's'}`)

    const args = ['-y']

    // 先指定起始时间（在 -i 之前加 -ss 更快，但不够精确）
    args.push('-ss', String(startSec))
    args.push('-i', inputPath)

    // 指定结束时间（相对于 -ss 之后的时长）
    if (endSec > 0 && endSec > startSec) {
      args.push('-t', String(endSec - startSec))
    }

    if (reEncode) {
      // 重新编码（帧精确，适合需要精确到帧的场景）
      args.push('-vcodec', 'libx264', '-preset', 'medium', '-crf', '22')
      args.push('-acodec', 'aac', '-b:a', '192k')
    } else {
      // 流复制（无损，速度极快，但精确到关键帧）
      args.push('-c', 'copy')
      // 避免音频偏移
      args.push('-avoid_negative_ts', 'make_zero')
    }

    args.push(outputPath)

    const proc = spawn('ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe'] })

    let errLog = ''
    proc.stderr.on('data', d => { errLog += d.toString() })

    proc.on('close', code => {
      if (code === 0) {
        resolve(outputPath)
      } else {
        reject(new Error(`视频剪辑失败（code=${code}）:\n${errLog.slice(-500)}`))
      }
    })

    proc.on('error', err => {
      reject(new Error(`ffmpeg 启动失败: ${err.message}`))
    })
  })
}

/**
 * 将 SRT 字幕烧录进视频（硬字幕）
 * 注意：这是破坏性操作，需要重新编码视频
 *
 * @param {string} videoPath  - 输入视频路径
 * @param {string} srtPath    - SRT 字幕文件路径
 * @param {string} outputPath - 输出视频路径
 * @param {object} subtitleStyle - 字幕样式配置
 * @returns {Promise<string>} 输出文件路径
 */
async function exportWithSubtitles(videoPath, srtPath, outputPath, subtitleStyle = {}) {
  return new Promise((resolve, reject) => {
    console.log('[trimmer] 嵌入字幕:', srtPath)

    // 字幕样式配置（ASS/SSA 格式参数）
    const fontSize = subtitleStyle.fontSize || 24
    const fontName = subtitleStyle.fontName || 'PingFang SC'
    const primaryColor = subtitleStyle.color || '&H00FFFFFF' // 白色
    const outlineColor = subtitleStyle.outlineColor || '&H00000000' // 黑色描边
    const shadowColor = subtitleStyle.shadowColor || '&H80000000'
    const outline = subtitleStyle.outline !== undefined ? subtitleStyle.outline : 2
    const shadow = subtitleStyle.shadow !== undefined ? subtitleStyle.shadow : 1
    const marginV = subtitleStyle.marginV || 30 // 底部边距

    // 转义 SRT 路径中的特殊字符（macOS 路径含空格或特殊符号时需要）
    const escapedSrtPath = srtPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")

    // subtitles 滤镜参数
    const subtitlesFilter = `subtitles='${escapedSrtPath}':force_style='FontName=${fontName},FontSize=${fontSize},PrimaryColour=${primaryColor},OutlineColour=${outlineColor},ShadowColour=${shadowColor},Outline=${outline},Shadow=${shadow},MarginV=${marginV}'`

    const args = [
      '-y',
      '-i', videoPath,
      '-vf', subtitlesFilter,
      '-vcodec', 'libx264',
      '-preset', 'medium',
      '-crf', '22',
      '-acodec', 'copy', // 音频直接复制，不重编码
      outputPath,
    ]

    const proc = spawn('ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe'] })

    let errLog = ''
    proc.stderr.on('data', d => { errLog += d.toString() })

    proc.on('close', code => {
      if (code === 0) {
        resolve(outputPath)
      } else {
        reject(new Error(`字幕嵌入失败（code=${code}）:\n${errLog.slice(-500)}`))
      }
    })

    proc.on('error', err => {
      reject(new Error(`ffmpeg 启动失败: ${err.message}`))
    })
  })
}

/**
 * 从转写文本生成 SRT 字幕文件
 * @param {Array} segments - [{start, end, text}]
 * @param {string} outputPath - 输出 .srt 文件路径
 */
async function generateSRT(segments, outputPath) {
  const formatSRTTime = (sec) => {
    const h = Math.floor(sec / 3600)
    const m = Math.floor((sec % 3600) / 60)
    const s = Math.floor(sec % 60)
    const ms = Math.round((sec % 1) * 1000)
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`
  }

  const content = segments.map((seg, i) => {
    return `${i + 1}\n${formatSRTTime(seg.start)} --> ${formatSRTTime(seg.end)}\n${seg.text.trim()}\n`
  }).join('\n')

  const fs = require('fs').promises
  await fs.writeFile(outputPath, content, 'utf-8')
  return outputPath
}

/**
 * 获取视频的详细信息（分辨率、帧率、时长等）
 * @param {string} filePath
 */
async function getVideoInfo(filePath) {
  return new Promise((resolve, reject) => {
    const args = [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_streams',
      '-show_format',
      filePath,
    ]

    const proc = spawn('ffprobe', args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    proc.stdout.on('data', d => { out += d.toString() })

    proc.on('close', code => {
      if (code === 0) {
        try {
          const info = JSON.parse(out)
          const videoStream = info.streams.find(s => s.codec_type === 'video')
          const audioStream = info.streams.find(s => s.codec_type === 'audio')
          resolve({
            duration: parseFloat(info.format.duration) || 0,
            width: videoStream ? videoStream.width : 0,
            height: videoStream ? videoStream.height : 0,
            fps: videoStream ? eval(videoStream.r_frame_rate) : 0, // 如 "30000/1001"
            videoCodec: videoStream ? videoStream.codec_name : '',
            audioCodec: audioStream ? audioStream.codec_name : '',
            bitrate: parseInt(info.format.bit_rate) || 0,
            size: parseInt(info.format.size) || 0,
          })
        } catch (e) {
          resolve({ duration: 0, width: 0, height: 0, fps: 0 })
        }
      } else {
        resolve({ duration: 0, width: 0, height: 0, fps: 0 })
      }
    })
    proc.on('error', () => resolve({ duration: 0, width: 0, height: 0, fps: 0 }))
  })
}

module.exports = {
  trimVideo,
  exportWithSubtitles,
  generateSRT,
  getVideoInfo,
}
