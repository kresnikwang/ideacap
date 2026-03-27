// src/main/sharing.js - 文件分享模块
// 支持 AirDrop、Google Drive、Dropbox、OneDrive 上传
const { shell, dialog } = require('electron')
const { execFile, exec } = require('child_process')
const path = require('path')
const fs = require('fs')
const https = require('https')
const http = require('http')
const { URL } = require('url')

/**
 * 通过 AirDrop 分享文件
 * macOS 特有：通过 AppleScript 调用 AirDrop 分享界面
 * 或者通过 shell.openPath 打开文件让系统处理
 *
 * @param {string} filePath - 要分享的文件路径
 */
async function shareViaAirDrop(filePath) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'darwin') {
      reject(new Error('AirDrop 仅在 macOS 上可用'))
      return
    }

    // 方式1：通过 AppleScript 打开 AirDrop 分享面板
    // share 命令会弹出 AirDrop 选择界面让用户选择接收方
    const escapedPath = filePath.replace(/"/g, '\\"')
    const appleScript = `
      set theFile to POSIX file "${escapedPath}"
      tell application "Finder"
        activate
        open theFile
      end tell
      tell application "System Events"
        keystroke "s" using {command down, shift down}
      end tell
    `

    // 更直接的方法：调用 sharingd 或使用 share sheet
    // 使用 osascript 执行 AppleScript
    const osascript = `
      use framework "Foundation"
      use framework "AppKit"
      use scripting additions
      
      set theFile to POSIX file "${escapedPath}"
      set filePath to "${escapedPath}"
      
      do shell script "open -a Finder " & quoted form of "${escapedPath}"
    `

    // 实际上最简单有效的方式：用 Finder reveal + 分享菜单
    // 这里用 shell 命令调用
    execFile('osascript', ['-e', `
      set filePath to "${escapedPath}"
      tell application "Finder"
        reveal POSIX file filePath
        activate
      end tell
    `], (err) => {
      if (err) {
        // 如果 osascript 失败，fallback 到 shell.showItemInFolder
        shell.showItemInFolder(filePath)
      }
      // 提示用户手动分享
      resolve({
        success: true,
        message: '已在 Finder 中显示文件，请右键点击文件选择"分享"→"AirDrop"',
      })
    })
  })
}

/**
 * 通用文件上传辅助函数（支持 multipart/form-data）
 * @param {object} options
 */
function uploadFileHTTP(options) {
  return new Promise((resolve, reject) => {
    const { url, method, headers, body, onProgress } = options

    const parsedUrl = new URL(url)
    const isHttps = parsedUrl.protocol === 'https:'
    const lib = isHttps ? https : http

    const req = lib.request({
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (isHttps ? 443 : 80),
      path: parsedUrl.pathname + parsedUrl.search,
      method: method || 'POST',
      headers,
    }, (res) => {
      let data = ''
      res.on('data', chunk => { data += chunk.toString() })
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try { resolve(JSON.parse(data)) }
          catch { resolve({ raw: data }) }
        } else {
          reject(new Error(`HTTP ${res.statusCode}: ${data.slice(0, 200)}`))
        }
      })
    })

    req.on('error', reject)

    if (body) {
      req.write(body)
    }
    req.end()
  })
}

/**
 * 上传文件到 Google Drive
 * 使用 Google Drive REST API v3（resumable upload）
 *
 * @param {string} filePath - 本地文件路径
 * @param {string} accessToken - Google OAuth2 Access Token
 * @param {object} metadata - 文件元数据 { name, parents }
 */
async function uploadToGoogleDrive(filePath, accessToken, metadata = {}) {
  if (!accessToken) throw new Error('需要 Google OAuth2 Access Token')
  if (!fs.existsSync(filePath)) throw new Error(`文件不存在: ${filePath}`)

  const fileName = metadata.name || path.basename(filePath)
  const fileStats = fs.statSync(filePath)
  const fileSize = fileStats.size
  const mimeType = getMimeType(filePath)

  console.log(`[sharing] 上传到 Google Drive: ${fileName} (${(fileSize / 1024 / 1024).toFixed(1)} MB)`)

  // Step 1：发起 resumable upload 会话，获取 upload URL
  const initResponse = await new Promise((resolve, reject) => {
    const body = JSON.stringify({
      name: fileName,
      parents: metadata.parents || [],
    })

    const req = https.request({
      hostname: 'www.googleapis.com',
      path: '/upload/drive/v3/files?uploadType=resumable',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': fileSize,
        'Content-Length': Buffer.byteLength(body),
      },
    }, (res) => {
      const uploadUrl = res.headers.location
      if (uploadUrl) resolve(uploadUrl)
      else reject(new Error('未获取到上传 URL，请检查 Access Token'))
    })

    req.on('error', reject)
    req.write(body)
    req.end()
  })

  // Step 2：上传文件内容
  const uploadUrl = initResponse
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(uploadUrl)
    const fileStream = fs.createReadStream(filePath)
    let uploaded = 0

    const req = https.request({
      hostname: parsedUrl.hostname,
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'PUT',
      headers: {
        'Content-Type': mimeType,
        'Content-Length': fileSize,
      },
    }, (res) => {
      let data = ''
      res.on('data', chunk => { data += chunk.toString() })
      res.on('end', () => {
        if (res.statusCode === 200 || res.statusCode === 201) {
          try { resolve({ success: true, file: JSON.parse(data) }) }
          catch { resolve({ success: true, raw: data }) }
        } else {
          reject(new Error(`上传失败 HTTP ${res.statusCode}: ${data.slice(0, 200)}`))
        }
      })
    })

    req.on('error', reject)

    fileStream.on('data', chunk => {
      uploaded += chunk.length
      // 进度回调（可选）
    })

    fileStream.pipe(req)
  })
}

/**
 * 上传文件到 Dropbox
 * 使用 Dropbox API v2（files/upload）
 * 大文件（>150MB）自动切换到 upload_session
 *
 * @param {string} filePath - 本地文件路径
 * @param {string} accessToken - Dropbox Access Token
 * @param {string} dropboxPath - Dropbox 中的目标路径（如 "/Videos/recording.mp4"）
 */
async function uploadToDropbox(filePath, accessToken, dropboxPath) {
  if (!accessToken) throw new Error('需要 Dropbox Access Token')
  if (!fs.existsSync(filePath)) throw new Error(`文件不存在: ${filePath}`)

  const fileStats = fs.statSync(filePath)
  const fileSize = fileStats.size
  const destPath = dropboxPath || `/${path.basename(filePath)}`

  console.log(`[sharing] 上传到 Dropbox: ${destPath} (${(fileSize / 1024 / 1024).toFixed(1)} MB)`)

  // 150MB 以内使用简单上传
  const MAX_SIMPLE_UPLOAD = 150 * 1024 * 1024

  if (fileSize <= MAX_SIMPLE_UPLOAD) {
    // 简单上传
    return new Promise((resolve, reject) => {
      const fileBuffer = fs.readFileSync(filePath)

      const req = https.request({
        hostname: 'content.dropboxapi.com',
        path: '/2/files/upload',
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': JSON.stringify({
            path: destPath,
            mode: 'add',
            autorename: true,
            mute: false,
          }),
          'Content-Length': fileSize,
        },
      }, (res) => {
        let data = ''
        res.on('data', chunk => { data += chunk.toString() })
        res.on('end', () => {
          if (res.statusCode === 200) {
            try { resolve({ success: true, file: JSON.parse(data) }) }
            catch { resolve({ success: true }) }
          } else {
            reject(new Error(`Dropbox 上传失败 HTTP ${res.statusCode}: ${data.slice(0, 200)}`))
          }
        })
      })

      req.on('error', reject)
      req.write(fileBuffer)
      req.end()
    })
  } else {
    // 大文件分片上传（upload_session）
    const CHUNK_SIZE = 150 * 1024 * 1024 // 150MB per chunk
    const fileBuffer = fs.readFileSync(filePath)

    // Step 1: 开始上传会话
    const sessionResult = await new Promise((resolve, reject) => {
      const firstChunk = fileBuffer.slice(0, CHUNK_SIZE)
      const req = https.request({
        hostname: 'content.dropboxapi.com',
        path: '/2/files/upload_session/start',
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': JSON.stringify({ close: false }),
          'Content-Length': firstChunk.length,
        },
      }, (res) => {
        let data = ''
        res.on('data', c => { data += c.toString() })
        res.on('end', () => {
          try { resolve(JSON.parse(data)) }
          catch { reject(new Error('解析 session ID 失败')) }
        })
      })
      req.on('error', reject)
      req.write(firstChunk)
      req.end()
    })

    const sessionId = sessionResult.session_id
    let offset = CHUNK_SIZE

    // Step 2: 上传剩余分片
    while (offset < fileSize - CHUNK_SIZE) {
      const chunk = fileBuffer.slice(offset, offset + CHUNK_SIZE)
      await new Promise((resolve, reject) => {
        const req = https.request({
          hostname: 'content.dropboxapi.com',
          path: '/2/files/upload_session/append_v2',
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/octet-stream',
            'Dropbox-API-Arg': JSON.stringify({
              cursor: { session_id: sessionId, offset },
              close: false,
            }),
            'Content-Length': chunk.length,
          },
        }, (res) => { res.on('data', () => {}); res.on('end', resolve) })
        req.on('error', reject)
        req.write(chunk)
        req.end()
      })
      offset += CHUNK_SIZE
    }

    // Step 3: 结束并提交
    const lastChunk = fileBuffer.slice(offset)
    return new Promise((resolve, reject) => {
      const req = https.request({
        hostname: 'content.dropboxapi.com',
        path: '/2/files/upload_session/finish',
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': JSON.stringify({
            cursor: { session_id: sessionId, offset },
            commit: { path: destPath, mode: 'add', autorename: true },
          }),
          'Content-Length': lastChunk.length,
        },
      }, (res) => {
        let data = ''
        res.on('data', c => { data += c.toString() })
        res.on('end', () => {
          try { resolve({ success: true, file: JSON.parse(data) }) }
          catch { resolve({ success: true }) }
        })
      })
      req.on('error', reject)
      req.write(lastChunk)
      req.end()
    })
  }
}

/**
 * 上传文件到 OneDrive
 * 使用 Microsoft Graph API（upload session）
 *
 * @param {string} filePath - 本地文件路径
 * @param {string} accessToken - Microsoft OAuth2 Access Token
 * @param {string} onedrivePath - OneDrive 目标路径（如 "Videos/recording.mp4"）
 */
async function uploadToOneDrive(filePath, accessToken, onedrivePath) {
  if (!accessToken) throw new Error('需要 OneDrive Access Token')
  if (!fs.existsSync(filePath)) throw new Error(`文件不存在: ${filePath}`)

  const fileStats = fs.statSync(filePath)
  const fileSize = fileStats.size
  const destPath = onedrivePath || path.basename(filePath)

  console.log(`[sharing] 上传到 OneDrive: ${destPath} (${(fileSize / 1024 / 1024).toFixed(1)} MB)`)

  // Step 1: 创建上传会话
  const sessionUrl = await new Promise((resolve, reject) => {
    const body = JSON.stringify({
      item: {
        '@microsoft.graph.conflictBehavior': 'rename',
        name: path.basename(destPath),
      },
    })

    const req = https.request({
      hostname: 'graph.microsoft.com',
      path: `/v1.0/me/drive/root:/${encodeURIComponent(destPath)}:/createUploadSession`,
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    }, (res) => {
      let data = ''
      res.on('data', c => { data += c.toString() })
      res.on('end', () => {
        try {
          const result = JSON.parse(data)
          resolve(result.uploadUrl)
        } catch (e) {
          reject(new Error(`创建 OneDrive 上传会话失败: ${data.slice(0, 200)}`))
        }
      })
    })
    req.on('error', reject)
    req.write(body)
    req.end()
  })

  // Step 2: 分片上传（每片最大 60MB）
  const CHUNK_SIZE = 60 * 1024 * 1024
  const fileBuffer = fs.readFileSync(filePath)
  let offset = 0

  while (offset < fileSize) {
    const end = Math.min(offset + CHUNK_SIZE, fileSize)
    const chunk = fileBuffer.slice(offset, end)
    const parsedUrl = new URL(sessionUrl)

    await new Promise((resolve, reject) => {
      const lib = parsedUrl.protocol === 'https:' ? https : http
      const req = lib.request({
        hostname: parsedUrl.hostname,
        path: parsedUrl.pathname + parsedUrl.search,
        method: 'PUT',
        headers: {
          'Content-Length': chunk.length,
          'Content-Range': `bytes ${offset}-${end - 1}/${fileSize}`,
          'Content-Type': 'application/octet-stream',
        },
      }, (res) => {
        let data = ''
        res.on('data', c => { data += c.toString() })
        res.on('end', () => {
          if (res.statusCode === 200 || res.statusCode === 201 || res.statusCode === 202) {
            resolve()
          } else {
            reject(new Error(`OneDrive 上传失败 HTTP ${res.statusCode}: ${data.slice(0, 200)}`))
          }
        })
      })
      req.on('error', reject)
      req.write(chunk)
      req.end()
    })

    offset = end
  }

  return { success: true, path: destPath }
}

/**
 * 根据文件扩展名获取 MIME 类型
 */
function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  const mimeTypes = {
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.m4a': 'audio/mp4',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.mkv': 'video/x-matroska',
  }
  return mimeTypes[ext] || 'application/octet-stream'
}

module.exports = {
  shareViaAirDrop,
  uploadToGoogleDrive,
  uploadToDropbox,
  uploadToOneDrive,
}
