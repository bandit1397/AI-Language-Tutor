"""로컬 AI(Ollama) 한국어 해석.

- 집 PC 에서만 돌린다. 결과는 work/<id>/ai.json 에 문장별로 저장(캐시)되고 학습팩에 함께 들어간다.
- 문단 단위로 번호를 붙여 보내 문맥을 살린다 (한 번에 최대 6문장).
- 중간에 멈춰도 다시 실행하면 이어서 한다. 검수에서 문장을 고치면 그 문장만 다시 번역한다.
- 문법 설명은 AI 에 맡기지 않는다 (4B 모델은 문형을 자주 틀린다) → viewer 의 문형 사전이 담당.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.request
from typing import Callable

OLLAMA = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/")
if not OLLAMA.startswith("http"):
    OLLAMA = "http://" + OLLAMA
MODEL = os.environ.get("LT_AI_MODEL", "gemma3:4b")
BATCH = 6

LANG_EN = {"ja": "Japanese", "zh": "Chinese"}
NON_HANGUL = re.compile(r"[\u3040-\u30ff\u3400-\u9fff]")  # 가나·한자가 섞이면 실패로 본다
LATIN = re.compile(r"[A-Za-z]{2,}")
NUMBERED = re.compile(r"^\s*(\d+)[.)．]\s*(.*)$")


class AIError(RuntimeError):
    pass


def key(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]


def _post(path: str, body: dict, timeout: float = 900) -> dict:
    req = urllib.request.Request(OLLAMA + path, json.dumps(body).encode("utf-8"), {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except urllib.error.URLError as e:
        raise AIError(f"Ollama 에 연결할 수 없습니다 ({OLLAMA}). Ollama 를 실행했는지 확인하세요. [{e}]") from e


def check() -> None:
    try:
        with urllib.request.urlopen(OLLAMA + "/api/tags", timeout=10) as r:
            names = {m["name"] for m in json.load(r).get("models", [])}
    except (urllib.error.URLError, OSError) as e:
        raise AIError(f"Ollama 에 연결할 수 없습니다 ({OLLAMA}). 시작 메뉴에서 Ollama 를 실행하세요. [{e}]") from e
    if MODEL not in names and MODEL + ":latest" not in names:
        raise AIError(f"AI 모델 {MODEL} 이 없습니다. 명령창에서  ollama pull {MODEL}  을 실행하세요 (약 3.3GB, 한 번만).")


def _chat(system: str, user: str) -> str:
    r = _post("/api/chat", {
        "model": MODEL, "stream": False, "keep_alive": "10m",
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        "options": {"temperature": 0.1, "num_ctx": 2048, "num_predict": 900},
    })
    return r.get("message", {}).get("content", "")


def _system(lang: str, strict: bool = False) -> str:
    s = (f"You are a professional {LANG_EN[lang]}-to-Korean translator for Korean learners. "
         f"Translate each numbered {LANG_EN[lang]} sentence into natural, accurate Korean, keeping the meaning of every phrase. "
         "Output only the translations, one line per sentence, each starting with the same number. "
         "Write Korean in Hangul only: no Chinese characters, no Japanese kana. "
         "Rules: write place names, people's names and brand names by their original pronunciation in Hangul "
         "(上野 → 우에노, 港区 → 미나토구, 新橋 → 신바시, 北京 → 베이징); "
         "keep every number exactly as written and do not add any number, year or fact that is not in the original; "
         "keep currency units (円 → 엔, 元 → 위안); "
         "for idioms and set expressions, translate the meaning, not word by word; "
         "use the plain written style ending in -다 (like a newspaper or textbook); "
         "do not add parentheses, readings or notes.")
    if strict:
        s += " Do not merge or split sentences. Do not add explanations."
    return s


def clean(ko: str) -> str:
    """'초만원(초만원)', '일본 열도(니혼쇼도)' 처럼 덧붙인 괄호를 지운다."""
    ko = re.sub(r"\s*\([^()]{1,20}\)", lambda m: "" if re.fullmatch(r"\s*\([\uac00-\ud7a3\s·]+\)", m.group(0)) else m.group(0), ko)
    return re.sub(r"\s{2,}", " ", ko).strip()


def _parse(out: str, n: int) -> list[str] | None:
    lines = [l.strip() for l in out.strip().splitlines() if l.strip()]
    if n == 1 and lines:
        # 한 문장이면 번호와 상관없이 받는다 (번호를 빼먹거나, 원문의 항목 번호 '7、' 를 번호로 쓰는 경우)
        text = " ".join(lines)
        m = NUMBERED.match(text)
        if m and m.group(1) == "1":
            text = m.group(2)
        return [clean(text)] if text.strip() else None
    got: dict[int, str] = {}
    for line in out.splitlines():
        m = NUMBERED.match(line)
        if m and 1 <= int(m.group(1)) <= n:
            got[int(m.group(1))] = m.group(2).strip().strip('"“”')
    if len(got) != n or any(not v for v in got.values()):
        return None
    return [clean(got[i]) for i in range(1, n + 1)]


def translate_batch(sents: list[str], lang: str, context: str = "") -> list[str]:
    user = ""
    if context:
        user += f"(Previous sentence, for context only — do not translate: {context})\n\n"
    user += "\n".join(f"{i + 1}. {s}" for i, s in enumerate(sents))
    fallback = None
    for strict in (False, True):
        res = _parse(_chat(_system(lang, strict), user), len(sents))
        if res and not any(NON_HANGUL.search(r) or _stray_latin(r, src) for r, src in zip(res, sents)):
            return res
        fallback = fallback or res
    # 묶음이 안 맞으면 한 문장씩
    if len(sents) > 1:
        return [translate_batch([s], lang, context)[0] for s in sents]
    # 한자·가나가 조금 섞였더라도 빈칸보다는 낫다
    return [fallback[0] if fallback else ""]


def translate_sentences(sentences: list[dict], lang: str, cache: dict, save: Callable[[dict], None],
                        progress: Callable[[str], None] = print) -> dict:
    """sentences: project.sentences() 결과. cache: {key: ko}. 새로 번역한 만큼 cache 를 채우고 save 를 부른다."""
    todo = [s for s in sentences if key(s["text"]) not in cache and _worth(s["text"])]
    if not todo:
        return cache
    check()
    # 문단별로 묶고, 문단 안에서는 BATCH 문장씩
    groups: list[list[dict]] = []
    for s in todo:
        if groups and groups[-1][-1]["para"] == s["para"] and len(groups[-1]) < BATCH \
                and sentences.index(s) == sentences.index(groups[-1][-1]) + 1:
            groups[-1].append(s)
        else:
            groups.append([s])
    done, t0 = 0, time.time()
    for g in groups:
        i = sentences.index(g[0])
        prev = sentences[i - 1]["text"] if i > 0 and sentences[i - 1]["para"] == g[0]["para"] else ""
        kos = translate_batch([s["text"] for s in g], lang, prev)
        for s, ko in zip(g, kos):
            if ko:
                cache[key(s["text"])] = ko
        save(cache)
        done += len(g)
        per = (time.time() - t0) / done
        progress(f"AI 해석 {done}/{len(todo)}문장 · 남은 시간 약 {per * (len(todo) - done) / 60:.0f}분")
    return cache


def _stray_latin(ko: str, src: str) -> bool:
    """원문에 없는 영어 단어가 섞였는가 ('old 베이징')"""
    return any(w.lower() not in src.lower() for w in LATIN.findall(ko))


def _worth(text: str) -> bool:
    return bool(re.search(r"[\u3040-\u30ff\u3400-\u9fff]", text))  # 숫자·기호만 있는 줄은 건너뜀
