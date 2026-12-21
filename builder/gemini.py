"""Gemini(구글) 클라우드 AI — 선택 사항. 집 PC에서 학습팩을 만들 때만 쓴다.

API 키가 있으면(set-gemini-key.bat 로 저장, 또는 환경변수 GEMINI_API_KEY) 문장마다
  ko      한국어 해석
  grammar 이 문장의 문법 설명 1~3개 (한국어)
  yomi    한자 단어의 읽기 (일본어) → viewer 읽기 다수결에서 가장 무게를 둔다
  ocr     OCR 오류로 보이는 글자 (예: ベット → ペット)
를 한 번에 만든다. 키가 없거나 실패하면 builder/ai.py 의 로컬 AI(Ollama)를 그대로 쓴다.

무료 등급은 분당·하루 요청 수에 한도가 있다 → 문단 단위로 여러 문장을 묶어 보내고, 429 면 기다렸다 다시 한다.
무료 등급에서는 입력 내용이 구글 서비스 개선에 쓰일 수 있다 → 교재 문장만 보낸다.
"""
from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.request
from functools import lru_cache
from pathlib import Path

from .config import LT_HOME

API = "https://generativelanguage.googleapis.com/v1beta"
KEY_FILE = LT_HOME / "gemini_api_key.txt"   # 저장소 밖 (D:\LanguageTutor)
BATCH = 30                                  # 한 번에 보내는 최대 문장 수 (쪽 단위로 묶는다)
MIN_INTERVAL = 7.0                          # 요청 사이 최소 간격(초) — 무료 등급 분당 한도 여유


class GeminiError(RuntimeError):
    pass


def api_key() -> str:
    k = os.environ.get("GEMINI_API_KEY", "").strip()
    if not k and KEY_FILE.exists():
        k = KEY_FILE.read_text(encoding="utf-8").strip()
    return k if k.isascii() and k.isprintable() and len(k) >= 20 else ""   # 잘못 저장된 키는 없는 것으로


def enabled() -> bool:
    return bool(api_key()) and os.environ.get("LT_AI", "").lower() != "local"


def _request(method: str, path: str, body: dict | None = None, timeout: float = 300) -> dict:
    req = urllib.request.Request(API + path, data=json.dumps(body).encode("utf-8") if body is not None else None,
                                 method=method, headers={"Content-Type": "application/json", "x-goog-api-key": api_key()})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:500]
        if e.code == 400 and detail.lstrip().startswith("<"):
            detail = "API 키 형식이 잘못되었습니다. set-gemini-key.bat 로 키를 다시 넣으세요."
        elif "API_KEY_INVALID" in detail or "API key not valid" in detail:
            detail = "API 키가 올바르지 않습니다 (지워졌거나 잘못 복사됨). set-gemini-key.bat 로 다시 넣으세요."
        elif e.code == 403:
            detail = "이 키로는 Gemini 를 쓸 수 없습니다 (키 제한 또는 권한). AI Studio 에서 새 키를 만들어 보세요. " + detail[:200]
        raise GeminiError(f"HTTP {e.code}: {detail}") from e
    except TimeoutError as e:
        raise GeminiError("HTTP 504: 응답 시간 초과") from e
    except (urllib.error.URLError, OSError) as e:
        if "timed out" in str(e):
            raise GeminiError("HTTP 504: 응답 시간 초과") from e
        raise GeminiError(f"Gemini 에 연결할 수 없습니다 (인터넷 확인): {e}") from e


STATE_FILE = LT_HOME / "gemini_state.json"   # 마지막으로 잘 응답한 모델 (다음 실행은 그 모델부터)
_fallback = [-1]  # 지금 쓰는 모델의 candidates() 위치 (-1 = 아직 안 정함)
_spent: set[str] = set()  # 이번 실행에서 오늘 한도가 끝난 모델


def _start_index() -> int:
    c = candidates()
    try:
        good = json.loads(STATE_FILE.read_text(encoding="utf-8")).get("good", "")
    except (OSError, ValueError):
        good = ""
    return c.index(good) if good in c else 0


def model() -> str:
    c = candidates()
    if _fallback[0] < 0:
        _fallback[0] = _start_index()
    return c[_fallback[0] % len(c)]


def _next_model(why: str, tried: set[str], skip: set[str] = frozenset()) -> bool:
    """아직 안 써 본 flash → (모두 써 봤으면) lite → (그것도 썼으면) 처음부터 다시. skip 은 오늘 한도가 끝난 모델.
    더 쓸 모델이 없으면 False."""
    c = candidates()
    tried.add(model())
    usable = [m for m in c if m not in skip]
    if not usable:
        return False
    n = len(c)
    order = [c[(_fallback[0] + k) % n] for k in range(1, n + 1)]
    pick = next((m for m in order if m in usable and m not in tried and "lite" not in m), None) \
        or next((m for m in order if m in usable and m not in tried), None)
    if pick is None:  # 한 바퀴 다 돌았음 → 다시 처음(lite 아닌 것)부터
        tried.clear()
        pick = next((m for m in order if m in usable and "lite" not in m), usable[0])
    _fallback[0] = c.index(pick)
    print(f"\n  {why} → {pick.split('/')[-1]} 로 바꿉니다")
    return True


def _remember_good() -> None:
    m = model()
    if "lite" in m:   # lite 는 임시방편이라 기억하지 않는다
        return
    try:
        STATE_FILE.write_text(json.dumps({"good": m, "at": time.strftime("%Y-%m-%d %H:%M")}), encoding="utf-8")
    except OSError:
        pass


def _model_cache_clear() -> None:
    candidates.cache_clear()
    _fallback[0] = -1
    _spent.clear()


model.cache_clear = _model_cache_clear  # type: ignore[attr-defined]


@lru_cache(maxsize=1)
def candidates() -> list[str]:
    """쓸 모델 순서.
    LT_GEMINI_MODELS="gemini-3.6-flash,gemini-3.5-flash" 처럼 직접 정할 수 있다 (LT_GEMINI_MODEL 은 하나만).
    기본: 정식 flash 최신 4개를 '오래된 것부터' → 마지막에 flash-lite.
      가장 새 모델은 사용자가 몰려 과부하(503)·시간 초과가 잦고, 이 용도(문장 해석·문법)에서는 품질 차이가 작다.
      과부하면 다음 모델로 넘어가고, 잘 응답한 모델은 기억해 다음 실행에서 그 모델부터 쓴다."""
    ms = os.environ.get("LT_GEMINI_MODELS", "") or os.environ.get("LT_GEMINI_MODEL", "")
    ms = [m.strip() for m in ms.split(",") if m.strip()]
    if ms:
        return [m if m.startswith("models/") else "models/" + m for m in ms]
    names = []
    page = ""
    for _ in range(5):
        r = _request("GET", "/models?pageSize=200" + (f"&pageToken={page}" if page else ""))
        names += [x["name"] for x in r.get("models", []) if "generateContent" in x.get("supportedGenerationMethods", [])]
        page = r.get("nextPageToken", "")
        if not page:
            break
    bad = re.compile(r"lite|image|tts|audio|live|embed|vision|thinking|exp|learnlm|robotics|computer|native|omni|preview|latest")

    def ver(n: str) -> tuple:
        v = re.search(r"gemini-(\d+(?:\.\d+)?)", n)
        return ("preview" not in n, float(v.group(1)) if v else 0, "latest" not in n)

    flash = sorted([n for n in names if "flash" in n and not bad.search(n)], key=ver, reverse=True)[:4][::-1]
    # 마지막 수단: 가벼운 flash-lite (품질은 낮지만 붐빌 때도 대개 응답함). 나중에 다시 실행하면 flash 로 다시 만든다
    bad_lite = re.compile(r"image|tts|audio|live|embed|preview|latest|omni")
    lite = sorted([n for n in names if "flash-lite" in n and not bad_lite.search(n)], key=ver, reverse=True)[:1]
    if not flash and not lite:
        raise GeminiError("쓸 수 있는 Gemini flash 모델을 찾지 못했습니다. LT_GEMINI_MODEL 로 지정하세요.")
    return flash + lite


def check() -> str:
    if not api_key():
        raise GeminiError("Gemini API 키가 없습니다. set-gemini-key.bat 를 실행하세요.")
    return model()


LANG = {"ja": "Japanese", "zh": "Chinese"}


def _schema(lang: str) -> dict:
    item = {
        "type": "OBJECT",
        "properties": {
            "n": {"type": "INTEGER"},
            "ko": {"type": "STRING"},
            "grammar": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
                "point": {"type": "STRING"}, "explain": {"type": "STRING"}}, "required": ["point", "explain"]}},
            "ocr": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
                "wrong": {"type": "STRING"}, "right": {"type": "STRING"}}, "required": ["wrong", "right"]}},
        },
        "required": ["n", "ko", "grammar", "ocr"],
    }
    if lang == "ja":
        item["properties"]["yomi"] = {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "word": {"type": "STRING"}, "kana": {"type": "STRING"}}, "required": ["word", "kana"]}}
        item["required"].append("yomi")
    return {"type": "OBJECT", "properties": {"items": {"type": "ARRAY", "items": item}}, "required": ["items"]}


def _system(lang: str) -> str:
    L = LANG[lang]
    s = (f"You help a Korean adult study {L} from a textbook. The sentences were read by OCR from phone photos. "
         "For EACH numbered sentence return one item with the same n:\n"
         f"- ko: an accurate, natural Korean translation (plain written style ending in -다). Write proper nouns by their "
         f"original pronunciation in Hangul, keep numbers and currency (円 → 엔, 元 → 위안). If the sentence is cut off, translate what is there.\n"
         "- grammar: 1 to 3 grammar points a learner at JLPT N3-N1 / HSK 4-6 level should notice in THIS sentence "
         "(set patterns, particles with special use, conjugations, idioms). point = the expression as written in the original "
         f"{L} (e.g. ～につれて), explain = a short Korean explanation of its meaning and how it works in this sentence. "
         "Do not explain trivial words.\n"
         "- ocr: characters that look like OCR mistakes (e.g. ベット where ペット fits, 口 for ロ, wrong kanji). "
         "Empty list if none. Never 'fix' correct text.\n")
    if lang == "ja":
        s += ("- yomi: the reading in hiragana of EVERY word that contains kanji, as used in this context "
              "(word = exactly as written in the sentence, including okurigana; kana = hiragana reading of that exact string). "
              "Use standard readings (日本 = にほん unless a name requires にっぽん). Do not include numbers written with digits.\n")
    s += "Return JSON only."
    return s


_last = [0.0]


def _generate(lang: str, sents: list[str], context: str) -> list[dict]:
    user = ""
    if context:
        user += f"(Previous sentence, for context only: {context})\n\n"
    user += "\n".join(f"{i + 1}. {s}" for i, s in enumerate(sents))
    body = {
        "systemInstruction": {"parts": [{"text": _system(lang)}]},
        "contents": [{"role": "user", "parts": [{"text": user}]}],
        "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json", "responseSchema": _schema(lang)},
    }
    busy = 0
    spent, tried = _spent, set()
    for attempt in range(15):
        wait = MIN_INTERVAL - (time.time() - _last[0])
        if wait > 0:
            time.sleep(wait)
        _last[0] = time.time()
        try:
            r = _request("POST", f"/{model()}:generateContent", body, timeout=180)
        except GeminiError as e:
            msg = str(e)
            if "HTTP 404" in msg and len(candidates()) > 1:  # 새 사용자에게 막힌 모델
                spent.add(model())
                if _next_model("쓸 수 없는 모델", tried, spent):
                    continue
                raise
            if "HTTP 503" in msg or "HTTP 504" in msg:   # 과부하·시간 초과 → 바로 다음 모델
                busy += 1
                if len(sents) > 6 and busy >= max(1, sum("lite" not in c for c in candidates())):  # 정식 모델이 다 붐비면 lite 로 가기 전에 반으로 나눠 보낸다
                    h = len(sents) // 2
                    return _generate(lang, sents[:h], context) + _generate(lang, sents[h:], sents[h - 1])
                if len(candidates()) > 1:
                    _next_model("Gemini 과부하" if "503" in msg else "응답 시간 초과", tried, spent)
                # 후보를 한 바퀴 다 돌았으면 조금 길게 쉰다
                time.sleep(30 if not tried else 3)
                continue
            if "HTTP 429" in msg or "HTTP 500" in msg:
                if "PerDay" in msg or "per day" in msg.lower():
                    spent.add(model())   # 하루 한도는 모델마다 따로 → 다음 모델
                    if _next_model("오늘 한도 소진", tried, spent):
                        continue
                    raise GeminiError("Gemini 무료 등급의 오늘 사용 한도를 다 썼습니다. 내일 다시 실행하면 이어서 합니다.") from e
                m = re.search(r'"retryDelay":\s*"(\d+)', msg)
                time.sleep(int(m.group(1)) + 2 if m else 20 * (attempt + 1))
                continue
            raise
        try:
            text = "".join(p.get("text", "") for p in r["candidates"][0]["content"]["parts"])
            items = json.loads(text)["items"]
        except (KeyError, IndexError, ValueError):
            time.sleep(3)
            continue
        got = {it.get("n"): it for it in items if isinstance(it, dict)}
        if all(i + 1 in got for i in range(len(sents))):
            _remember_good()
            return [got[i + 1] for i in range(len(sents))]
        if len(sents) > 1:  # 개수가 안 맞으면 반씩
            h = len(sents) // 2
            return _generate(lang, sents[:h], context) + _generate(lang, sents[h:], sents[h - 1])
    if len(sents) > 1:  # 묶음이 크면 작게 나눠 한 번 더
        h = len(sents) // 2
        return _generate(lang, sents[:h], context) + _generate(lang, sents[h:], sents[h - 1])
    raise GeminiError("Gemini 가 지금 붐벼서 응답을 받지 못했습니다. 잠시 뒤(또는 내일) 다시 실행하면 남은 문장만 이어서 합니다.")


def _u16(s: str) -> int:
    return len(s.encode("utf-16-le")) // 2


KANJI = re.compile(r"[\u3400-\u9fff\uf900-\ufaff々〆]")
HIRA = re.compile(r"^[\u3041-\u309fー]+$")


def yomi_spans(text: str, yomi: list[dict]) -> list[list]:
    """[{word, kana}] → [[시작, 끝, かな, ""]] (문장 앞에서부터 차례로 찾는다)"""
    out, pos = [], 0
    for y in yomi or []:
        w, k = str(y.get("word", "")), str(y.get("kana", ""))
        k = "".join(chr(ord(c) - 0x60) if "\u30a1" <= c <= "\u30f6" else c for c in k)
        if not w or not KANJI.search(w) or not HIRA.match(k) or re.search(r"[0-9０-９]", w):
            continue
        at = text.find(w, pos)
        if at < 0:
            at = text.find(w)
            if at < 0:
                continue
        else:
            pos = at + len(w)
        a = _u16(text[:at])
        out.append([a, a + _u16(w), k, ""])
    return out


def analyze_sentences(sentences: list[dict], lang: str, cache: dict, save, progress) -> dict:
    """cache: {key: {ko, grammar, yomi, ocr, model}}  — 없는 문장만 보낸다."""
    from .ai import _worth, clean, key

    todo = [s for s in sentences if _worth(s["text"]) and
            (key(s["text"]) not in cache or "lite" in cache[key(s["text"])].get("model", ""))]  # lite 결과는 다시
    if not todo:
        return cache
    m = check()
    groups: list[list[dict]] = []
    for s in todo:
        if groups and groups[-1][-1]["page"] == s["page"] and len(groups[-1]) < BATCH \
                and sentences.index(s) == sentences.index(groups[-1][-1]) + 1:
            groups[-1].append(s)
        else:
            groups.append([s])
    done, t0 = 0, time.time()
    for g in groups:
        i = sentences.index(g[0])
        prev = sentences[i - 1]["text"] if i > 0 else ""
        res = _generate(lang, [s["text"] for s in g], prev)
        for s, r in zip(g, res):
            cache[key(s["text"])] = {
                "ko": clean(str(r.get("ko", ""))),
                "grammar": [{"point": str(x.get("point", "")), "explain": str(x.get("explain", ""))}
                            for x in r.get("grammar", []) if x.get("point")][:3],
                "ocr": [{"wrong": str(x.get("wrong", "")), "right": str(x.get("right", ""))}
                        for x in r.get("ocr", []) if x.get("wrong") and x.get("wrong") != x.get("right")
                        and str(x.get("wrong")) in s["text"]][:3],
                "yomi": yomi_spans(s["text"], r.get("yomi", [])) if lang == "ja" else [],
                "model": model().split("/")[-1],
            }
        save(cache)
        done += len(g)
        per = (time.time() - t0) / done
        progress(f"Gemini 분석 {done}/{len(todo)}문장 · 남은 시간 약 {per * (len(todo) - done) / 60:.0f}분")
    return cache
