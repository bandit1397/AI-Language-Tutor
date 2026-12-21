"""OCR (RapidOCR · PP-OCRv6 다국어 small 모델) + 가로쓰기 레이아웃 분석.

레이아웃 분석이 하는 일
  - 기울기 보정: 글상자 윗변 기울기의 중앙값으로 페이지 회전각을 구해 좌표를 바로 세운다
  - 후리가나·병음 걸러내기: 본문보다 훨씬 작은 가나/로마자 글상자 → kind="ruby" (기본 제외)
  - 머리글·쪽 번호: 위/아래 가장자리의 짧은 글 → kind="edge" (기본 제외)
  - 같은 줄의 글상자 합치기, 문단 나누기(들여쓰기·짧은 줄·넓은 줄간격·제목)
"""
from __future__ import annotations

import math
import re
import statistics
from functools import lru_cache

import numpy as np
from PIL import Image

from .config import MODELS

KANA_ONLY = re.compile(r"^[\u3040-\u30ffー・\s]+$")
LATIN_ONLY = re.compile(r"^[\sA-Za-zÀ-ɏāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüÜ'’\-]+$")
DIGITS_ONLY = re.compile(r"^[\s0-9０-９\-–—·.()（）/]+$")
HAN = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")
SENT_END = re.compile(r"[。．.！？!?」』”)）]$")
ASCII_END = re.compile(r"[A-Za-z0-9,;:]$")
ASCII_START = re.compile(r"^[A-Za-z0-9]")


@lru_cache(maxsize=1)
def _engine():
    from rapidocr import ModelType, RapidOCR

    MODELS.mkdir(parents=True, exist_ok=True)
    return RapidOCR(params={
        "Global.model_root_dir": str(MODELS),
        "Global.log_level": "error",
        "Det.model_type": ModelType.SMALL,
        "Rec.model_type": ModelType.SMALL,
    })


def recognize(img: Image.Image) -> list[dict]:
    """글상자 목록: [{pts: [[x,y]*4], text, score}] (좌상, 우상, 우하, 좌하)"""
    res = _engine()(np.asarray(img.convert("RGB")))
    if res.boxes is None:
        return []
    return [
        {"pts": [[round(float(x), 1), round(float(y), 1)] for x, y in box], "text": str(txt).strip(), "score": round(float(s), 3)}
        for box, txt, s in zip(res.boxes, res.txts, res.scores)
        if str(txt).strip()
    ]


# ---------------------------------------------------------------- 레이아웃
def _geom(pts, cos, sin, cx, cy):
    """기울기 보정 좌표계에서의 상자 범위."""
    rx = [(x - cx) * cos + (y - cy) * sin + cx for x, y in pts]
    ry = [-(x - cx) * sin + (y - cy) * cos + cy for x, y in pts]
    h = (math.dist(pts[0], pts[3]) + math.dist(pts[1], pts[2])) / 2
    return min(rx), max(rx), min(ry), max(ry), h


def analyze_layout(boxes: list[dict], width: int, height: int, lang: str) -> dict:
    if not boxes:
        return {"angle": 0, "rows": []}

    # 1) 기울기: 충분히 긴 상자 윗변 각도의 중앙값
    angles = []
    for b in boxes:
        (x0, y0), (x1, y1) = b["pts"][0], b["pts"][1]
        if x1 - x0 > 4 * abs(b["pts"][3][1] - y0) + 1:
            angles.append(math.atan2(y1 - y0, x1 - x0))
    angle = statistics.median(angles) if angles else 0.0
    cos, sin = math.cos(angle), math.sin(angle)
    cx, cy = width / 2, height / 2

    items = []
    for b in boxes:
        x0, x1, y0, y1, h = _geom(b["pts"], cos, sin, cx, cy)
        items.append({**b, "x0": x0, "x1": x1, "y0": y0, "y1": y1, "h": h, "cy": (y0 + y1) / 2})

    # 2) 본문 글자 높이: 6자 이상 글상자 높이의 중앙값
    long_h = [it["h"] for it in items if len(it["text"]) >= 6]
    href = statistics.median(long_h or [it["h"] for it in items])

    # 3) 종류 판정
    top_band, bottom_band = height * 0.10, height * 0.90
    for it in items:
        t = it["text"]
        small = it["h"] < 0.72 * href
        has_han = bool(HAN.search(t))
        if small and (not has_han or it["score"] < 0.6):
            it["kind"] = "ruby"  # 후리가나·병음·그 조각 (후리가나에는 한자가 없다)
        elif (it["cy"] < top_band or it["cy"] > bottom_band) and (len(t) <= 12 or DIGITS_ONLY.match(t)):
            it["kind"] = "edge"  # 머리글·쪽 번호
        elif it["h"] > 1.18 * href and 2 <= len(t) <= 30 and has_han and not SENT_END.search(t):
            it["kind"] = "title"
        else:
            it["kind"] = "text"

    # 4) 같은 줄 합치기 (종류별로)
    rows: list[dict] = []
    for it in sorted(items, key=lambda i: (i["cy"], i["x0"])):
        for r in rows:
            if r["kind"] == it["kind"] and abs(r["cy"] - it["cy"]) < 0.45 * max(r["h"], it["h"]) \
                    and (it["x0"] > r["x1"] - 0.5 * href or it["x1"] < r["x0"] + 0.5 * href):
                r["parts"].append(it)
                r["x0"], r["x1"] = min(r["x0"], it["x0"]), max(r["x1"], it["x1"])
                r["y0"], r["y1"] = min(r["y0"], it["y0"]), max(r["y1"], it["y1"])
                break
        else:
            rows.append({"kind": it["kind"], "parts": [it], "x0": it["x0"], "x1": it["x1"],
                         "y0": it["y0"], "y1": it["y1"], "cy": it["cy"], "h": it["h"]})
    for r in rows:
        r["parts"].sort(key=lambda p: p["x0"])
        text = ""
        for p in r["parts"]:
            text += (" " if text and ASCII_END.search(text) and ASCII_START.search(p["text"]) else "") + p["text"]
        r["text"] = text
        r["score"] = min(p["score"] for p in r["parts"])
    rows.sort(key=lambda r: (r["cy"], r["x0"]))

    # 5) 문단 나누기 (본문·제목 줄만 대상)
    body = [r for r in rows if r["kind"] in ("text", "title")]
    texts = [r for r in body if r["kind"] == "text" and len(r["text"]) >= 6] or body
    left = float(np.percentile([r["x0"] for r in texts], 15)) if texts else 0
    right = float(np.percentile([r["x1"] for r in texts], 85)) if texts else width
    gaps = [b["y0"] - a["y1"] for a, b in zip(body, body[1:]) if a["kind"] == b["kind"] == "text"]
    gap_ref = statistics.median(gaps) if gaps else href
    prev = None
    for r in body:
        indent = r["x0"] > left + 0.7 * href
        r["indent"] = bool(indent)
        br = prev is None or r["kind"] == "title" or prev["kind"] == "title"
        if prev is not None and not br:
            prev_short = prev["x1"] < right - 1.5 * href
            wide_gap = (r["y0"] - prev["y1"]) > max(1.6 * gap_ref, gap_ref + 0.8 * href)
            br = indent or prev_short or wide_gap
        r["br"] = bool(br)
        prev = r

    out = []
    for i, r in enumerate(rows):
        out.append({
            "id": i,
            "kind": r["kind"],
            "keep": r["kind"] in ("text", "title"),
            "br": r.get("br", False),
            "indent": r.get("indent", False),
            "text": r["text"],
            "ocr": r["text"],
            "score": r["score"],
            "boxes": [p["pts"] for p in r["parts"]],
        })
    return {"angle": round(math.degrees(angle), 2), "href": round(href, 1), "rows": out}


# ---------------------------------------------------------------- 문장 나누기
TERMINATORS = set("。．！？!?")
CLOSERS = set("」』）)\"”’")
NO_CUT_AFTER = set("とっ、，")  # 「元気ですか。」と言った → 자르지 않음


def split_sentences(text: str) -> list[str]:
    """viewer/js/core.js 의 LT.splitSentences 와 같은 규칙 (바꿀 때 둘 다 고칠 것)."""
    out, start, i, n = [], 0, 0, len(text)
    while i < n:
        if text[i] in TERMINATORS:
            j = i
            while j < n and text[j] in TERMINATORS:
                j += 1
            while j < n and text[j] in CLOSERS:
                j += 1
            if j >= n or text[j] not in NO_CUT_AFTER:
                s = text[start:j].strip()
                if s:
                    out.append(s)
                start = j
            i = j
        else:
            i += 1
    s = text[start:].strip()
    if s:
        out.append(s)
    return out
