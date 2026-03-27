// src/main/transcriber.js - 调用本地 Whisper 进行语音转写
const { spawn } = require('child_process')
const path = require('path')

/**
 * 调用 Python Whisper 脚本转写音频/视频文件
 * @param {string} filePath - 音频或视频文件路径
 * @returns {Promise<{text: string, segments: Array}>}
 */
async function transcribeAudio(filePath) {
  const scriptPath = path.join(__dirname, '../../scripts/transcribe.py')

  return new Promise((resolve, reject) => {
    console.log('开始转写:', filePath)

    const proc = spawn('python3', [scriptPath, filePath], {
      stdio: ['ignore', 'pipe', 'pipe']
    })

    let stdout = ''
    let stderr = ''

    proc.stdout.on('data', (data) => {
      stdout += data.toString()
    })

    proc.stderr.on('data', (data) => {
      // Whisper 会把进度信息输出到 stderr，这里记录日志
      const msg = data.toString()
      stderr += msg
      console.log('[Whisper]', msg.trim())
    })

    proc.on('close', (code) => {
      if (code !== 0) {
        // 常见错误提示
        let errMsg = `Whisper 转写失败 (退出码 ${code})`
        if (stderr.includes('No module named')) {
          errMsg = '未找到 whisper 模块，请运行: pip3 install openai-whisper'
        } else if (stderr.includes('No such file')) {
          errMsg = `找不到文件: ${filePath}`
        }
        return reject(new Error(errMsg))
      }

      try {
        const result = JSON.parse(stdout.trim())
        resolve({
          text: result.text,
          segments: result.segments || [],
        })
      } catch (e) {
        reject(new Error('Whisper 输出解析失败: ' + e.message))
      }
    })

    proc.on('error', (err) => {
      reject(new Error(`无法启动 python3: ${err.message}。请确认已安装 Python3。`))
    })
  })
}

module.exports = { transcribeAudio }
