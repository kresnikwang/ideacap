#!/usr/bin/env python3
# scripts/transcribe.py - 使用本地 Whisper 转写音频/视频文件
# 用法: python3 transcribe.py <文件路径>
# 输出: JSON 格式的转写结果到 stdout

import sys
import json

def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "请提供音频文件路径"}, ensure_ascii=False))
        sys.exit(1)

    file_path = sys.argv[1]

    try:
        import whisper
    except ImportError:
        print(json.dumps({
            "error": "未安装 whisper，请运行: pip3 install openai-whisper"
        }, ensure_ascii=False))
        sys.exit(1)

    try:
        # 加载模型（base 模型速度和质量均衡；中文推荐 small 或 medium）
        # 可选：tiny, base, small, medium, large
        model_size = sys.argv[2] if len(sys.argv) > 2 else "base"
        print(f"[Whisper] 加载模型: {model_size}", file=sys.stderr)
        model = whisper.load_model(model_size)

        print(f"[Whisper] 开始转写: {file_path}", file=sys.stderr)
        result = model.transcribe(
            file_path,
            language="zh",          # 指定中文，提升准确率
            task="transcribe",       # transcribe = 原语言转写，translate = 翻译成英文
            verbose=False,
            fp16=False,              # CPU 推理时关闭 fp16
        )

        # 格式化 segments（时间戳片段）
        segments = []
        for seg in result.get("segments", []):
            segments.append({
                "start": round(seg["start"], 2),
                "end": round(seg["end"], 2),
                "text": seg["text"].strip(),
            })

        output = {
            "text": result["text"].strip(),
            "segments": segments,
            "language": result.get("language", "zh"),
        }

        print(json.dumps(output, ensure_ascii=False))

    except FileNotFoundError:
        print(json.dumps({"error": f"找不到文件: {file_path}"}, ensure_ascii=False))
        sys.exit(1)
    except Exception as e:
        print(json.dumps({"error": f"转写失败: {str(e)}"}, ensure_ascii=False))
        sys.exit(1)

if __name__ == "__main__":
    main()
