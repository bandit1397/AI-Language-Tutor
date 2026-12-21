"""일본어 읽기(요미가나) 보정 — 집 PC에서 Sudachi(최신 사전)로 읽기를 계산해 학습팩에 넣는다.

viewer 의 kuromoji(IPADIC, 오래된 사전)는 문맥에 맞는 읽기를 자주 틀린다
(日本人との間 → ま, 日本人 → にっぽんじん …). Sudachi(SudachiDict full) 는 훨씬 정확하다.

하지만 Sudachi 도 문맥에 따라 틀린다 (の上野駅 → うわの). 그래서 UniDic(MeCab) 읽기도 함께 넣고,
viewer 에서 kuromoji · Sudachi · UniDic 세 읽기의 다수결로 정한다 (셋 다 다르면 Sudachi).

학습팩 문장마다 "yomi": {"s": [[시작, 끝, "ひらがな", "품사"], ...], "u": [...]} (위치 = JS 문자열 위치, UTF-16)
- Sudachi 는 B 단위의 읽기를 A 단위(더 잘게)로 나눠 둔다 → viewer 가 kuromoji 단어 경계에 맞춰 이어 붙인다.
- 한자가 들어 있는 단어만 넣는다. 숫자는 넣지 않는다 (viewer 의 숫자+조수사 읽기가 더 정확).
"""
from __future__ import annotations

import re
from functools import lru_cache

KANJI = re.compile(r"[\u3400-\u9fff\uf900-\ufaff々〆]")
DIGIT = re.compile(r"[0-9０-９]")
# Sudachi 도 틀리는 것: 시간·범위 명사 + 中(じゅう) — 一日中, 一年中, 世界中, 町中, 体中 …
# 표준 읽기 우선 (분석기들이 ニッポン 을 고르는 경우가 많다. 日本銀行 등 고유명사는 B 단위로 따로 묶여 영향 없음)
PREFER = {"日本": "にほん"}
JUU_BEFORE = re.compile(r"(?:日|年|晩|夜|世界|町|家|体|国|部屋|学校|会社|午前|午後|月|週)$")


@lru_cache(maxsize=1)
def _tok():
    from sudachipy import Dictionary

    try:
        return Dictionary(dict="full").create()
    except Exception:  # noqa: BLE001  full 사전이 없으면 core
        return Dictionary().create()


def _hira(s: str) -> str:
    return "".join(chr(ord(c) - 0x60) if "\u30a1" <= c <= "\u30f6" else c for c in s)


def _u16(s: str) -> int:
    return len(s.encode("utf-16-le")) // 2


def available() -> bool:
    try:
        _tok()
        return True
    except Exception:  # noqa: BLE001
        return False


@lru_cache(maxsize=1)
def _unidic():
    import fugashi

    return fugashi.Tagger()


def readings(text: str) -> dict:
    out = {"s": sudachi_spans(text)}
    try:
        out["u"] = unidic_spans(text)
    except Exception:  # noqa: BLE001  UniDic 이 없으면 Sudachi 만
        pass
    return out


def unidic_spans(text: str) -> list[list]:
    out, pos = [], 0
    for w in _unidic()(text):
        s = w.surface
        at = text.find(s, pos)
        if at < 0:
            continue
        pos = at + len(s)
        k = w.feature.kana
        if not KANJI.search(s) or DIGIT.search(s) or not k:
            continue
        r = _hira(k)
        if re.search(r"[^\u3041-\u309fー]", r):
            continue
        if s == "中" and w.feature.pos1 == "接尾辞" and JUU_BEFORE.search(text[:at]):
            r = "じゅう"
        r = PREFER.get(s, r)
        a = _u16(text[:at])
        out.append([a, a + _u16(s), r, w.feature.pos1])
    return out


def sudachi_spans(text: str) -> list[list]:
    from sudachipy import SplitMode

    tok = _tok()
    out: list[list] = []
    for mb in tok.tokenize(text, SplitMode.B):
        surf = mb.surface()
        if not KANJI.search(surf):
            continue
        base = _u16(text[:mb.begin()])
        subs = mb.split(SplitMode.A)
        joined = "".join(m.reading_form() for m in subs)
        parts = subs if (len(subs) > 1 and joined == mb.reading_form()) else [mb]
        prev = text[:mb.begin()]
        for m in parts:
            s = m.surface()
            if not KANJI.search(s) or DIGIT.search(s):
                prev += s
                continue
            r = _hira(m.reading_form())
            pos = m.part_of_speech()
            if s == "中" and pos[0] == "接尾辞" and JUU_BEFORE.search(prev):
                r = "じゅう"
            r = PREFER.get(s, r)
            if r and r != "キゴウ" and not re.search(r"[^\u3041-\u309fー]", r):
                a = base + _u16(text[mb.begin():m.begin()])
                out.append([a, a + _u16(s), r, pos[0]])
            prev += s
    return out
