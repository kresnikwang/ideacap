// src/main/trimmer.js - 视频剪辑 + 字幕处理
'use strict'

const { spawn } = require('child_process')
const fs   = require('fs')
const path = require('path')

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg'

/** 运行 ffmpeg，返回 Promise */
function runFFmpeg(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let errBuf = ''
    proc.stderr.on('data', d => { errBuf += d.toString() })
    proc.on('close', code => {
      if (code === 0) resolve()
      else reject(new Error(`ffmpeg 错误 (${code}): ${errBuf.slice(-400)}`))
    })
    proc.on('error', reject)
  })
}

/**
 * 剪辑视频（首尾裁剪）
 * reEncode=false: stream copy（快速无损，但精度到关键帧）
 * reEncode=true:  重新编码（精准到帧，速度较慢）
 */
async function trim(inputPath, outputPath, startSec, endSec, reEncode = false) {
  const duration = endSec - startSec
  const args = [
    '-ss', String(startSec),
    '-i', inputPath,
    '-t', String(duration),
  ]
  if (reEncode) {
    args.push('-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-c:a', 'aac')
  } else {
    args.push('-c', 'copy')
  }
  args.push('-y', outputPath)
  await runFFmpeg(args)
}

/**
 * 从视频中提取音频 → M4A
 */
async function extractAudio(videoPath, outputPath) {
  await runFFmpeg([
    '-i', videoPath,
    '-vn',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-y', outputPath,
  ])
}

/**
 * 将 segments 写成 SRT 字幕文件
 * segments: [{ start, end, text }]  (时间单位：秒)
 */
function writeSRT(segments, srtPath) {
  const pad = n => String(Math.floor(n)).padStart(2, '0')
  const toSRTTime = sec => {
    const h   = Math.floor(sec / 3600)
    const m   = Math.floor((sec % 3600) / 60)
    const s   = Math.floor(sec % 60)
    const ms  = Math.round((sec - Math.floor(sec)) * 1000)
    return `${pad(h)}:${pad(m)}:${pad(s)},${String(ms).padStart(3,'0')}`
  }

  const content = segments.map((seg, i) =>
    `${i + 1}\n${toSRTTime(seg.start)} --> ${toSRTTime(seg.end)}\n${seg.text.trim()}\n`
  ).join('\n')

  fs.writeFileSync(srtPath, content, 'utf-8')
}

/**
 * 将 SRT 字幕烧录进视频
 */
async function burnSubtitles(videoPath, srtPath, outputPath) {
  // subtitles filter 需要转义路径中的特殊字符
  const escapedSrt = srtPath.replace(/\\/g, '/').replace(/:/g, '\\:')
  await runFFmpeg([
    '-i', videoPath,
    '-vf', `subtitles='${escapedSrt}':force_style='FontName=PingFang SC,FontSize=18,PrimaryColour=&Hffffff,OutlineColour=&H000000,Outline=1'`,
    '-c:a', 'copy',
    '-y', outputPath,
  ])
}

module.exports = { trim, extractAudio, writeSRT, burnSubtitles }
