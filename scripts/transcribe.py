#!/usr/bin/env python3
"""Whisper 语音转写脚本 — 输出 JSON 格式"""
import sys, json, argparse

parser = argparse.ArgumentParser()
parser.add_argument('file', help='音视频文件路径')
parser.add_argument('--model', default='base', help='Whisper 模型 (tiny/base/small/medium/large)')
parser.add_argument('--format', default='json')
parser.add_argument('--language', default='zh')
args = parser.parse_args()

try:
    import whisper
except ImportError:
    print(json.dumps({"error": "未安装 whisper，请运行: pip3 install openai-whisper"}))
    sys.exit(1)

try:
    model  = whisper.load_model(args.model)
    result = model.transcribe(args.file, language=args.language, verbose=False)

    output = {
        "text": result["text"],
        "segments": [
            {"start": s["start"], "end": s["end"], "text": s["text"]}
            for s in result.get("segments", [])
        ]
    }
    print(json.dumps(output, ensure_ascii=False))
except Exception as e:
    print(json.dumps({"error": str(e)}))
    sys.exit(1)
