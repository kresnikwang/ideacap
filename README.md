# IdeaCap 🎙

> Mac 会议录制、转写、智能纪要一体化工具

## 功能特性

- 🖥️ **录屏** — 录制 Mac 屏幕（含鼠标轨迹）
- 🎙️ **双轨音频** — 同时录制麦克风（你的声音）+ 系统音频（Zoom/Teams 中对方的声音）
- 📹 **导出视频** — 保存为 MP4 文件
- 📝 **本地转写** — 使用 OpenAI Whisper 离线转写，隐私安全
- 🧠 **智能纪要** — 调用 Kimi AI 生成结构化会议纪要

---

## 安装步骤

### 1. 安装 Node.js 依赖

```bash
cd ideacap
npm install
```

### 2. 安装 Python Whisper

```bash
pip3 install openai-whisper
```

> 首次运行时，Whisper 会自动下载模型文件（base 模型约 150MB）。
> 中文识别推荐使用 `small` 模型（约 500MB），在 `scripts/transcribe.py` 中修改 `model_size` 参数。

### 3. 安装 ffmpeg（macOS）

```bash
brew install ffmpeg
```

### 4. 配置 Kimi API Key

在项目根目录创建 `.env` 文件：

```
KIMI_API_KEY=你的KimiAPIKey
```

或设置系统环境变量：

```bash
export KIMI_API_KEY=你的KimiAPIKey
```

---

## 运行方法

```bash
npm start
```

---

## macOS 系统音频录制（录制对方声音）

macOS 默认不允许直接录制系统音频，需要安装虚拟声卡：

### 方案一：BlackHole（免费推荐）

1. 下载安装 [BlackHole](https://existential.audio/blackhole/)
2. 在「音频 MIDI 设置」中创建「聚合设备」，合并麦克风 + BlackHole
3. 在 Zoom/Teams 中将扬声器设置为 BlackHole
4. 此时 ffmpeg 即可同时录到双轨音频

### 方案二：Loopback（付费）

功能更强大，适合专业用户。

---

## 查看音频设备列表

```bash
ffmpeg -f avfoundation -list_devices true -i ""
```

根据输出找到屏幕和麦克风的设备编号，在录制时可在界面中配置。

---

## 常见问题

**Q: 录制失败，提示权限不足？**  
A: 在「系统设置 → 隐私与安全性」中，授权 IdeaCap 访问「屏幕录制」和「麦克风」。

**Q: Whisper 转写很慢？**  
A: 首次运行需下载模型，之后会缓存。如果速度仍然慢，可以把模型改为 `tiny`（速度更快但准确率降低）。

**Q: Kimi 纪要生成失败？**  
A: 检查 `.env` 文件中的 API Key 是否正确，以及网络是否可以访问 `api.moonshot.cn`。

**Q: 没有录到对方的声音？**  
A: 需要配置系统音频虚拟声卡，参考上方「macOS 系统音频录制」章节。

---

## 文件保存位置

所有录制文件保存到：`~/Documents/IdeaCap/`

---

## 技术栈

| 模块 | 技术 |
|------|------|
| 桌面框架 | Electron |
| 前端 | 原生 HTML/CSS/JS |
| 录制 | ffmpeg + avfoundation |
| 转写 | OpenAI Whisper（本地） |
| 纪要 | Kimi API（moonshot-v1-8k） |
