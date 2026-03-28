// src/main/transcriber.js - Whisper 语音转写
'use strict'

const { execFile } = require('child_process')
const path = require('path')
const fs   = require('fs')
const os   = require('os')

const PYTHON_SCRIPT = path.join(__dirname, '../../scripts/transcribe.py')

/**
 * 调用 Python Whisper 脚本转写音视频文件
 * 返回 { text, segments: [{ start, end, text }] }
 */
function transcribe(filePath) {
  return new Promise((resolve, reject) => {
    const args = [PYTHON_SCRIPT, filePath, '--format', 'json']

    execFile('python3', args, { maxBuffer: 50 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`转写失败: ${stderr || err.message}`))
        return
      }
      try {
        const result = JSON.parse(stdout)
        resolve({
          text:     result.text || '',
          segments: (result.segments || []).map(s => ({
            start: s.start,
            end:   s.end,
            text:  s.text,
          })),
        })
      } catch (e) {
        // 如果 JSON 解析失败，返回纯文本
        resolve({ text: stdout.trim(), segments: [] })
      }
    })
  })
}

module.exports = { transcribe }
