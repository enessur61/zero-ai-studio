from __future__ import annotations

import hashlib
import io
import json
import sys
import wave
from array import array
from pathlib import Path
from typing import Any

VOICE_REVISION = "9beb8542b91ec176ad58adbf9f6085f96b6caa17"
VOICE_ID = "de_DE-thorsten_cc0-medium"
MODEL_SIZE_BYTES = 63_516_051
MODEL_SHA256 = "3fb6d89734bba7b995e398955722a1aae8ccd237bf64ed67f5256f79300fb62f"
VOICE_CONFIG_SHA256 = "d5909431612ff35daa899ed89c26fffa0de037a64559a9e4aecd80c7fddb9c41"


def validate_voice_wav(payload: bytes) -> None:
    if not 44 <= len(payload) <= 20 * 1024 * 1024:
        raise RuntimeError("Piper WAV has an invalid size")
    if int.from_bytes(payload[4:8], "little") + 8 != len(payload):
        raise RuntimeError("Piper returned an incomplete WAV container")
    with wave.open(io.BytesIO(payload), "rb") as audio:
        if (audio.getnchannels(), audio.getsampwidth(), audio.getframerate()) != (1, 2, 22050):
            raise RuntimeError("Piper returned unexpected PCM settings")
        frame_count = audio.getnframes()
        pcm = audio.readframes(frame_count)
    if len(pcm) != frame_count * 2:
        raise RuntimeError("Piper returned incomplete speech data")
    samples = array("h", pcm)
    if sys.byteorder == "big":
        samples.byteswap()
    active_samples = 0
    for sample in samples:
        if abs(sample) >= 64:
            active_samples += 1
            if active_samples >= 441:
                return
    raise RuntimeError("Piper returned silent or unusably quiet speech")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def validate_model_file(
    path: Path,
    expected_size: int = MODEL_SIZE_BYTES,
    expected_sha256: str = MODEL_SHA256,
) -> None:
    if not path.is_file() or path.stat().st_size != expected_size:
        raise RuntimeError("Piper voice model has an unexpected file size")
    if sha256_file(path) != expected_sha256:
        raise RuntimeError("Piper voice model failed the pinned SHA-256 integrity check")


def validate_voice_config(path: Path) -> dict[str, Any]:
    if not path.is_file() or path.stat().st_size > 1024 * 1024:
        raise RuntimeError("Piper voice config is missing or exceeds the size limit")
    try:
        config = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise RuntimeError("Piper voice config is not valid UTF-8 JSON") from exc

    if not isinstance(config, dict):
        raise RuntimeError("Piper voice config root must be a JSON object")
    audio = config.get("audio", {})
    espeak = config.get("espeak", {})
    inference = config.get("inference", {})
    if not all(isinstance(section, dict) for section in (audio, espeak, inference)):
        raise RuntimeError("Piper voice config sections must be JSON objects")
    expected = (
        config.get("phoneme_type") == "espeak"
        and config.get("num_symbols") == 256
        and config.get("num_speakers") == 1
        and config.get("piper_version") == "1.5.0"
        and config.get("default_speaker_id") == 0
        and audio.get("sample_rate") == 22050
        and espeak.get("voice") == "de"
        and inference.get("noise_scale") == 0.667
        and inference.get("length_scale") == 1.0
        and inference.get("noise_w") == 0.8
        and isinstance(config.get("phoneme_id_map"), dict)
        and bool(config["phoneme_id_map"])
    )
    if not expected:
        raise RuntimeError("Piper voice config does not match the pinned Thorsten CC0 medium metadata")
    return config
