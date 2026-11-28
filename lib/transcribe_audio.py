"""Transcribe the speech in a video/audio file with faster-whisper (runs locally on CPU).

Usage: python transcribe_audio.py <wav_path> [model_size]

The input must be a 16 kHz mono 16-bit WAV (the Node side extracts it with ffmpeg).

Writes one JSON object per line to stdout:
  {"type": "info", "duration": <seconds>, "language": "<code>"}
  {"type": "segment", "start": <s>, "end": <s>, "text": "..."}
"""
import json
import os
import sys
import wave

import numpy as np

from faster_whisper import WhisperModel


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def load_wav(path):
    with wave.open(path, "rb") as w:
        if w.getframerate() != 16000 or w.getnchannels() != 1 or w.getsampwidth() != 2:
            raise ValueError("expected 16 kHz mono 16-bit WAV")
        pcm = w.readframes(w.getnframes())
    return np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0


def main():
    sys.stdout.reconfigure(encoding="utf-8")  # transcript may contain non-ASCII text
    media_path = sys.argv[1]
    model_size = sys.argv[2] if len(sys.argv) > 2 else "small"

    emit({"type": "status", "message": f"Loading Whisper '{model_size}' model..."})
    model = WhisperModel(
        model_size,
        device="cpu",
        compute_type="int8",
        cpu_threads=os.cpu_count() or 4,
    )

    emit({"type": "status", "message": "Detecting language..."})
    segments, info = model.transcribe(
        load_wav(media_path),
        beam_size=5,
        vad_filter=True,  # skip long silences, which are common in meetings
        vad_parameters={"min_silence_duration_ms": 500},
    )
    emit({"type": "info", "duration": info.duration, "language": info.language})

    for seg in segments:
        emit({"type": "segment", "start": seg.start, "end": seg.end, "text": seg.text.strip()})


if __name__ == "__main__":
    main()
