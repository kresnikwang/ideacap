// src/main/kimi.js - Kimi AI 会议纪要
'use strict'

const https = require('https')

const KIMI_API_KEY = process.env.KIMI_API_KEY || ''
const KIMI_API_URL = 'https://api.moonshot.cn/v1/chat/completions'

const SYSTEM_PROMPT = `你是一位专业的会议助手。用户会给你提供会议录音的转写文本，请你：
1. 用中文生成结构清晰的会议纪要
2. 包含：会议概要、主要议题、重要决定、行动项（负责人+截止日期）
3. 使用 Markdown 格式，层次分明
4. 语言简洁，不要复述所有内容，只提炼关键信息`

function summarize(transcript) {
  if (!KIMI_API_KEY) {
    return Promise.reject(new Error('未配置 KIMI_API_KEY，请在 .env 文件中添加'))
  }

  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      model: 'moonshot-v1-8k',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user',   content: `请根据以下转写文本生成会议纪要：\n\n${transcript}` },
      ],
      temperature: 0.3,
      max_tokens:  2000,
    })

    const options = {
      method:   'POST',
      hostname: 'api.moonshot.cn',
      path:     '/v1/chat/completions',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${KIMI_API_KEY}`,
        'Content-Length': Buffer.byteLength(body),
      },
    }

    const req = https.request(options, res => {
      let data = ''
      res.on('data', chunk => { data += chunk })
      res.on('end', () => {
        try {
          const json = JSON.parse(data)
          if (json.error) { reject(new Error(json.error.message)); return }
          resolve(json.choices[0].message.content)
        } catch (e) {
          reject(new Error(`解析响应失败: ${e.message}`))
        }
      })
    })

    req.on('error', reject)
    req.write(body)
    req.end()
  })
}

module.exports = { summarize }
