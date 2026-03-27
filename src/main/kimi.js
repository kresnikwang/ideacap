// src/main/kimi.js - 调用 Kimi API 生成智能会议纪要
const https = require('https')

const KIMI_API_URL = 'https://api.moonshot.cn/v1/chat/completions'
const KIMI_MODEL = 'moonshot-v1-8k'

/**
 * 调用 Kimi API 生成结构化会议纪要
 * @param {string} transcript - 会议转写文字
 * @returns {Promise<string>} - Markdown 格式的会议纪要
 */
async function generateSummary(transcript) {
  const apiKey = process.env.KIMI_API_KEY
  if (!apiKey) {
    throw new Error('未配置 KIMI_API_KEY，请在 .env 文件中设置')
  }

  const systemPrompt = `你是一个专业的会议助手，擅长从会议录音转写中提取关键信息并生成结构化会议纪要。
请用简洁、专业的中文输出，格式为 Markdown。`

  const userPrompt = `请根据以下会议转写内容，生成一份结构化的会议纪要：

---
${transcript}
---

请按以下格式输出：

## 📋 会议主题
（根据内容推断）

## 👥 参与方
（根据内容推断，如无法判断请写"未知"）

## 🗣️ 关键讨论点
- 讨论点1
- 讨论点2
...

## ✅ 决议事项
- 决议1
- 决议2
...

## 📌 待办事项
| 事项 | 负责人 | 时间节点 |
|------|--------|----------|
| ... | ... | ... |

## 💡 其他备注
（重要信息、需要跟进的问题等）`

  const requestBody = JSON.stringify({
    model: KIMI_MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0.3, // 低温度保证输出稳定、专业
    max_tokens: 2000,
  })

  return new Promise((resolve, reject) => {
    const url = new URL(KIMI_API_URL)

    const options = {
      hostname: url.hostname,
      path: url.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
        'Content-Length': Buffer.byteLength(requestBody),
      },
    }

    const req = https.request(options, (res) => {
      let data = ''
      res.on('data', (chunk) => (data += chunk))
      res.on('end', () => {
        try {
          const json = JSON.parse(data)
          if (json.error) {
            return reject(new Error(`Kimi API 错误: ${json.error.message}`))
          }
          const content = json.choices?.[0]?.message?.content
          if (!content) {
            return reject(new Error('Kimi API 返回内容为空'))
          }
          resolve(content)
        } catch (e) {
          reject(new Error('Kimi API 响应解析失败: ' + e.message))
        }
      })
    })

    req.on('error', (err) => {
      reject(new Error(`网络请求失败: ${err.message}。请检查网络连接。`))
    })

    req.write(requestBody)
    req.end()
  })
}

module.exports = { generateSummary }
