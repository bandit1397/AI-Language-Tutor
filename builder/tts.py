"""문장 음성 MP3 만들기 (집 PC, 오프라인·무료).

- 일본어: VOICEVOX Core (D:\\LanguageTutor\\voicevox) — 기본 'VOICEVOX Nemo 女声1'
- 중국어: Kokoro-82M v1.1-zh (D:\\LanguageTutor\\kokoro) + misaki 병음(성조 변화 포함) — 기본 zf_001
- 결과는 work/<id>/audio/<문장 해시>-<목소리>.mp3 에 쌓아 두고(다시 만들 때 재사용) 학습팩에 복사한다.
- 사무실 PC에는 일본어·중국어 음성이 없으므로 학습팩의 MP3 로만 소리를 낸다.
- 속도 조절은 viewer 에서 재생 속도(playbackRate)로 한다.
"""
from __future__ import annotations

import hashlib
import io
import os
import time
import wave
from functools import lru_cache
from pathlib import Path
from typing import Callable

from .config import LT_HOME

VOICEVOX_DIR = Path(os.environ.get("LT_VOICEVOX", LT_HOME / "voicevox" / "core"))
KOKORO_DIR = Path(os.environ.get("LT_KOKORO", LT_HOME / "kokoro"))

# 목소리: (엔진, id, 크레딧)
VOICES = {
    "ja": {
        "f": ("voicevox", 10005, "VOICEVOX:女声1 (VOICEVOX Nemo)"),
        "m": ("voicevox", 10001, "VOICEVOX:男声1 (VOICEVOX Nemo)"),
    },
    "zh": {
        "f": ("kokoro", "zf_001", "Kokoro-82M v1.1-zh (Apache-2.0)"),
        "m": ("kokoro", "zm_009", "Kokoro-82M v1.1-zh (Apache-2.0)"),
    },
}
BITRATE = 64


class TTSError(RuntimeError):
    pass


def voice_for(lang: str, which: str = "") -> tuple[str, str | int, str]:
    which = which or os.environ.get("LT_VOICE", "f")
    return VOICES[lang][which if which in VOICES[lang] else "f"]


def audio_key(text: str, voice) -> str:
    return hashlib.sha1(f"{voice}|{text}".encode("utf-8")).hexdigest()[:16]


def _mp3(pcm: bytes, rate: int, channels: int = 1) -> bytes:
    import lameenc

    enc = lameenc.Encoder()
    enc.set_bit_rate(BITRATE)
    enc.set_in_sample_rate(rate)
    enc.set_channels(channels)
    enc.set_quality(2)
    return enc.encode(pcm) + enc.flush()


# ------------------------------------------------------------ 엔진
@lru_cache(maxsize=1)
def _voicevox():
    try:
        from voicevox_core.blocking import Onnxruntime, OpenJtalk, Synthesizer
    except ImportError as e:
        raise TTSError("VOICEVOX Core 가 설치되어 있지 않습니다. README 의 '음성 엔진 설치'를 보세요.") from e
    dll = VOICEVOX_DIR / "onnxruntime" / "lib" / "voicevox_onnxruntime.dll"
    dic = next((VOICEVOX_DIR / "dict").glob("open_jtalk_dic_utf_8-*"), None)
    if not dll.exists() or dic is None:
        raise TTSError(f"VOICEVOX 파일이 없습니다: {VOICEVOX_DIR}. README 의 '음성 엔진 설치'를 보세요.")
    ort = Onnxruntime.load_once(filename=str(dll))
    return Synthesizer(ort, OpenJtalk(str(dic)), cpu_num_threads=max(1, (os.cpu_count() or 4)))


def _voicevox_load(style_id: int) -> None:
    from voicevox_core.blocking import VoiceModelFile

    syn = _voicevox()
    if style_id in _loaded:
        return
    for f in sorted((VOICEVOX_DIR / "models" / "vvms").glob("*.vvm")):
        with VoiceModelFile.open(f) as m:
            ids = {s.id for c in m.metas for s in c.styles}
            if style_id in ids:
                if not syn.is_loaded_voice_model(m.id):
                    syn.load_voice_model(m)
                _loaded.update(ids)
                return
    raise TTSError(f"VOICEVOX 목소리 {style_id} 를 찾을 수 없습니다.")


_loaded: set[int] = set()


def _say_voicevox(text: str, style_id: int) -> bytes:
    _voicevox_load(style_id)
    w = _voicevox().tts(text, style_id)
    with wave.open(io.BytesIO(w)) as wf:
        return _mp3(wf.readframes(wf.getnframes()), wf.getframerate(), wf.getnchannels())


@lru_cache(maxsize=1)
def _kokoro():
    try:
        from kokoro_onnx import Kokoro
        from misaki import zh
    except ImportError as e:
        raise TTSError("Kokoro 가 설치되어 있지 않습니다. README 의 '음성 엔진 설치'를 보세요.") from e
    model = KOKORO_DIR / "kokoro-v1.1-zh.onnx"
    if not model.exists():
        raise TTSError(f"Kokoro 모델이 없습니다: {model}. README 의 '음성 엔진 설치'를 보세요.")
    k = Kokoro(str(model), str(KOKORO_DIR / "voices-v1.1-zh.bin"), vocab_config=str(KOKORO_DIR / "config.json"))
    return k, zh.ZHG2P(version="1.1")


def _say_kokoro(text: str, voice: str) -> bytes:
    import numpy as np

    k, g2p = _kokoro()
    ph, _ = g2p(text)
    samples, sr = k.create(ph, voice=voice, speed=1.0, is_phonemes=True)
    pcm = (np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes()
    return _mp3(pcm, sr, 1)


def say(text: str, lang: str, which: str = "") -> bytes:
    engine, vid, _ = voice_for(lang, which)
    return _say_voicevox(text, vid) if engine == "voicevox" else _say_kokoro(text, vid)


# ------------------------------------------------------------ 학습팩 문장 전체
def make_audio(sentences: list[dict], lang: str, cache_dir: Path, which: str = "",
               progress: Callable[[str], None] = print) -> dict[str, Path]:
    """문장 id → MP3 경로. 이미 만든 것은 다시 만들지 않는다."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    voice = voice_for(lang, which)
    out, todo = {}, []
    for s in sentences:
        f = cache_dir / f"{audio_key(s['text'], voice[1])}.mp3"
        out[s["id"]] = f
        if not f.exists() and _speakable(s["text"]):
            todo.append((s, f))
    t0 = time.time()
    for i, (s, f) in enumerate(todo, 1):
        f.write_bytes(say(s["text"], lang, which))
        per = (time.time() - t0) / i
        progress(f"음성 만들기 {i}/{len(todo)}문장 · 남은 시간 약 {per * (len(todo) - i) / 60:.0f}분")
    return {k: v for k, v in out.items() if v.exists()}


def missing(sentences: list[dict], lang: str, cache_dir: Path, which: str = "") -> int:
    voice = voice_for(lang, which)
    return sum(1 for s in sentences
               if _speakable(s["text"]) and not (cache_dir / f"{audio_key(s['text'], voice[1])}.mp3").exists())


def _speakable(text: str) -> bool:
    return any("\u3040" <= c <= "\u9fff" for c in text)
