"""일본어 OCR 자동 교정.

PP-OCR 이 자주 헷갈리는 글자를 앞뒤 문맥과 JMdict 로 확인해 고친다.
  - 히라가나 사이의 가타카나 닮은꼴: つながリ → つながり, ヘや → へや
  - 가타카나 사이의 한자 닮은꼴: 食品口ス → 食品ロス, 才ンライン → オンライン, デ一タ → データ
  - 구자체: 少子高齡化 → 少子高齢化
고친 내용은 [(위치, 원래 글자, 고친 글자)] 로 돌려 검수 화면에 보여 준다.
"""
from __future__ import annotations

import base64
import gzip
import json
from functools import lru_cache
from pathlib import Path

from .config import REPO

HIRA = lambda c: "\u3041" <= c <= "\u309f"  # noqa: E731
KATA = lambda c: ("\u30a1" <= c <= "\u30fa") or c == "ー"  # noqa: E731
KANJI = lambda c: "\u3400" <= c <= "\u9fff" or c in "々〆"  # noqa: E731

# 가타카나 → 히라가나 (모양이 같은 것)
KATA_TO_HIRA = {"リ": "り", "ヘ": "へ", "ベ": "べ", "ペ": "ぺ"}
# 한자·기호 → 가타카나 (모양이 비슷한 것)
TO_KATA = {"口": "ロ", "才": "オ", "力": "カ", "工": "エ", "二": "ニ", "卜": "ト", "夕": "タ", "八": "ハ",
           "一": "ー", "－": "ー", "—": "ー", "ㅡ": "ー"}


def _load_js_data(name: str):
    p = REPO / "viewer" / "data" / f"{name}.js"
    if not p.exists():
        return None
    s = p.read_text(encoding="utf-8")
    b64 = s[s.index('="') + 2: s.rindex('"')]
    return json.loads(gzip.decompress(base64.b64decode(b64)))


@lru_cache(maxsize=1)
def _dict():
    """(한자 표기 집합, 가타카나 단어 집합) — viewer/data/ja-words.js 에서. 없으면 빈 집합."""
    data = _load_js_data("ja-words")
    if not data:
        return set(), set()
    kanji_forms, kata = set(), set()
    for w in data["words"]:
        kanji_forms.update(w[0])
        for r in w[1]:
            if all(KATA(c) for c in r):
                kata.add(r)
    return kanji_forms, kata


@lru_cache(maxsize=1)
def _shinjitai() -> dict:
    p = Path(__file__).parent / "data" / "ja_shinjitai.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def _kata_run(chars: list[str], i: int) -> str:
    a = i
    while a > 0 and KATA(chars[a - 1]):
        a -= 1
    b = i + 1
    while b < len(chars) and KATA(chars[b]):
        b += 1
    return "".join(chars[a:b])


def fix_japanese(text: str, before: str = "", after: str = "") -> tuple[str, list]:
    """before/after: 같은 문단의 앞 줄 끝·다음 줄 첫머리 (줄 경계에 걸친 단어 '講座や才|ンライン' 용)."""
    text, dups = _dedup_kana(text)
    fixed, fixes = _fix_ctx(text, before, after)
    return fixed, dups + fixes


def _dedup_kana(text: str) -> tuple[str, list]:
    """인식기가 한 글자를 히라가나·가타카나로 두 번 내놓은 것 ('あまりリ、' '取リり組み') → 히라가나 하나로.
    가타카나 단어 안이면 건드리지 않는다."""
    out, fixes, i = [], [], 0
    while i < len(text):
        c, d = text[i], text[i + 1] if i + 1 < len(text) else ""
        if d and HIRA(c) != HIRA(d) and (HIRA(c) or HIRA(d)) and (KATA(c) or KATA(d)) \
                and chr(ord(min(c, d)) + 0x60) == max(c, d):
            prev = out[-1] if out else ""
            nxt = text[i + 2] if i + 2 < len(text) else ""
            if not (KATA(prev) or KATA(nxt)):
                h = min(c, d)  # 히라가나 쪽
                fixes.append((len(out), c + d, h))
                out.append(h)
                i += 2
                continue
        out.append(c)
        i += 1
    return "".join(out), fixes


def _fix_ctx(text: str, before: str, after: str) -> tuple[str, list]:
    if before or after:
        fixed, fixes = _fix(before + text + after)
        a, b = len(before), len(before) + len(text)
        return fixed[a:b], [(i - a, x, y) for i, x, y in fixes if a <= i < b]
    return _fix(text)


def _fix(text: str) -> tuple[str, list]:
    kanji_forms, kata_words = _dict()
    chars = list(text)
    fixes = []
    n = len(chars)

    # 1) 구자체 → 신자체
    sj = _shinjitai()
    for i, c in enumerate(chars):
        if c in sj:
            fixes.append((i, c, sj[c]))
            chars[i] = sj[c]

    # 2) 한자 닮은꼴 → 가타카나 (가타카나 단어 안에 있을 때)
    for i, c in enumerate(chars):
        if c not in TO_KATA:
            continue
        prev = chars[i - 1] if i > 0 else ""
        nxt = chars[i + 1] if i + 1 < n else ""
        if not (KATA(prev) or KATA(nxt)):
            continue
        # 앞 한자와 붙어 실제 단어가 되면(能力, 人口, 天才, 統一) 그대로 둔다
        if prev and KANJI(prev) and (prev + c) in kanji_forms:
            continue
        if c == "一" and nxt and KANJI(nxt) and not KATA(prev):
            continue  # 一覧 등
        cand = chars.copy()
        cand[i] = TO_KATA[c]
        run = _kata_run(cand, i)
        inside = KATA(prev) and (KATA(nxt) or not nxt or not (KANJI(nxt) or HIRA(nxt)) or HIRA(nxt))
        if run in kata_words or any(w in kata_words for w in (run[:k] for k in range(len(run), 1, -1))) or inside:
            fixes.append((i, c, TO_KATA[c]))
            chars[i] = TO_KATA[c]

    # 3) 가타카나 닮은꼴 → 히라가나 (가타카나 단어가 아닌 곳)
    for i, c in enumerate(chars):
        if c not in KATA_TO_HIRA:
            continue
        prev = chars[i - 1] if i > 0 else ""
        nxt = chars[i + 1] if i + 1 < n else ""
        if KATA(prev) or KATA(nxt):
            continue
        if HIRA(prev) or HIRA(nxt) or KANJI(prev):
            fixes.append((i, c, KATA_TO_HIRA[c]))
            chars[i] = KATA_TO_HIRA[c]

    return "".join(chars), fixes
