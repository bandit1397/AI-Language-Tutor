"""OCR (RapidOCR · PP-OCRv6 다국어 small 모델) + 가로쓰기 레이아웃 분석.

레이아웃 분석이 하는 일
  - 기울기 보정: 글상자 윗변 기울기의 중앙값으로 페이지 회전각을 구해 좌표를 바로 세운다
  - 후리가나·병음 걸러내기: 본문보다 훨씬 작은, 한자 없는 글상자 → kind="ruby" (기본 제외)
  - 머리글·쪽 번호: 위/아래 가장자리의 짧은 글 → kind="edge" (기본 제외)
  - 다단 편집: 가로 구분선·넓은 빈 줄·단 구조가 바뀌는 곳에서 '구역'을 나누고,
    구역 안에서는 세로 빈 공간으로 '단'을 나눠 왼쪽 단 → 오른쪽 단 순서로 읽는다
  - 같은 단 안에서 같은 줄 글상자 합치기, 문단 나누기(들여쓰기·짧은 줄·넓은 줄간격·제목·단 넘김)
  - 일본어 OCR 자동 교정 (ocrfix.py)
"""
from __future__ import annotations

import json
import math
import os
import re
import statistics
from functools import lru_cache

import numpy as np
from PIL import Image

from .config import MODELS

DIGITS_ONLY = re.compile(r"^[\s0-9０-９\-–—·.()（）/]+$")
HAN = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")
SENT_END = re.compile(r"[。．.！？!?」』”)）]$")
ASCII_END = re.compile(r"[A-Za-z0-9,;:]$")
ASCII_START = re.compile(r"^[A-Za-z0-9]")
PAGE_HEADER = re.compile(r"(^\d{1,4}\s+\S|\S\s+\d{1,4}$)")


# 글자 영역 검출 설정. 실제 휴대폰 촬영본(책장이 휘고 줄 간격이 좁음)에서 기본값은
# 이웃한 두 줄을 한 상자로 합치거나 흐린 줄을 버렸다 → 문턱을 낮추고 상자 확장을 줄인다.
DET_PARAMS = {"Det.box_thresh": 0.3, "Det.unclip_ratio": 1.0, "Det.limit_side_len": 1280, "Det.limit_type": "max"}
if os.environ.get("LT_DET_PARAMS"):  # 실험용
    DET_PARAMS = json.loads(os.environ["LT_DET_PARAMS"])


@lru_cache(maxsize=1)
def _engine():
    from rapidocr import ModelType, RapidOCR

    MODELS.mkdir(parents=True, exist_ok=True)
    return RapidOCR(params={
        "Global.model_root_dir": str(MODELS),
        "Global.log_level": "error",
        "Det.model_type": ModelType.SMALL,
        "Rec.model_type": ModelType.SMALL,
        **DET_PARAMS,
    })


def _rec_only(img: Image.Image) -> tuple[str, float]:
    r = _engine()(np.asarray(img.convert("RGB")), use_det=False, use_cls=False)
    if not r.txts:
        return "", 0.0
    return str(r.txts[0]).strip(), float(r.scores[0])


def recognize(img: Image.Image) -> list[dict]:
    """글상자 목록: [{pts: [[x,y]*4], text, score}] (좌상, 우상, 우하, 좌하)"""
    res = _engine()(np.asarray(img.convert("RGB")), use_det=True, use_cls=True, use_rec=True)
    if res.boxes is None:
        return []
    out = []
    for box, txt, s in zip(res.boxes, res.txts, res.scores):
        text, score = str(txt).strip(), float(s)
        pts = [[round(float(x), 1), round(float(y), 1)] for x, y in box]
        w = math.dist(pts[0], pts[1])
        h = math.dist(pts[0], pts[3]) or 1
        # 상자는 한 줄 전체인데 글자가 너무 적게 나온 경우(맨 앞 ①·● 등에 인식기가 혼동)
        # → 앞 글자 하나를 떼고 다시 읽는다
        if w / h >= 6 and len(text) < 0.35 * (w / h):
            xs, ys = [p[0] for p in pts], [p[1] for p in pts]
            crop = img.crop((int(min(xs) + 1.1 * h), int(min(ys) - 2), int(max(xs) + 2), int(max(ys) + 2)))
            t2, s2 = _rec_only(crop)
            if len(t2) > len(text) + 2:
                text = (text if len(text) <= 2 else "") + t2
                score = min(score, s2)
        if text:
            out.append({"pts": pts, "text": text, "score": round(score, 3)})
    return out


def detect_rules(img: Image.Image | None) -> list[tuple[float, float, float]]:
    """가로 구분선 [(y 중앙, x0, x1)] — 신문·교재의 칸 나누기 선."""
    if img is None:
        return []
    import cv2

    g = np.asarray(img.convert("L"))
    _, bw = cv2.threshold(g, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    k = cv2.getStructuringElement(cv2.MORPH_RECT, (max(40, g.shape[1] // 6), 1))
    lines = cv2.morphologyEx(bw, cv2.MORPH_OPEN, k)
    n, _, stats, _ = cv2.connectedComponentsWithStats(lines)
    out = []
    for i in range(1, n):
        x, y, w, h, _ = stats[i]
        if w > 0.25 * g.shape[1] and h < 15:
            out.append((y + h / 2, float(x), float(x + w)))
    return out


# ---------------------------------------------------------------- 레이아웃
def _overlap(a0, a1, b0, b1) -> float:
    return max(0.0, min(a1, b1) - max(a0, b0))


def _ends_sentence(text: str) -> bool:
    t = text.rstrip()
    while t and t[-1] in CLOSERS:
        t = t[:-1]
    return bool(t) and t[-1] in TERMINATORS


ITEM_START = re.compile(r"^\s*(?:\d{1,3}\s*[.．、)）]|[（(]\d{1,3}[)）]|[①-⑳]|[・•●○◆■□▶]|第\d)")


def continues(prev_text: str, text: str) -> bool:
    """앞 줄이 문장 중간(、 나 글자)에서 끝났고 이 줄이 항목 번호로 시작하지 않으면 같은 문단이다.
    (후리가나 줄이 끼어 줄 간격이 넓어 보이거나, 줄이 짧아 보여도 문단을 나누지 않는다)"""
    return bool(prev_text.strip()) and not _ends_sentence(prev_text) and not ITEM_START.match(text)


def _merge_line(parts: list[dict]) -> dict:
    parts = sorted(parts, key=lambda p: p["x0"])
    text = ""
    for p in parts:
        text += (" " if text and ASCII_END.search(text) and ASCII_START.search(p["text"]) else "") + p["text"]
    return {
        "kind": parts[0]["kind"], "parts": parts, "text": text,
        "score": min(p["score"] for p in parts),
        "x0": min(p["x0"] for p in parts), "x1": max(p["x1"] for p in parts),
        "y0": min(p["y0"] for p in parts), "y1": max(p["y1"] for p in parts),
        "cy": statistics.mean(p["cy"] for p in parts), "h": max(p["h"] for p in parts),
    }


def _lines(items: list[dict]) -> list[dict]:
    """같은 줄(세로 중심이 가까운) 글상자를 한 줄로."""
    rows: list[list[dict]] = []
    for it in sorted(items, key=lambda i: (i["cy"], i["x0"])):
        for r in rows:
            if abs(statistics.mean(p["cy"] for p in r) - it["cy"]) < 0.45 * max(it["h"], max(p["h"] for p in r)):
                r.append(it)
                break
        else:
            rows.append([it])
    return sorted((_merge_line(r) for r in rows), key=lambda r: r["cy"])


def _common_left(xs: list[float], href: float) -> float:
    """가장 많은 줄이 모여 시작하는 왼쪽 위치 (들여쓴 첫 줄·내어쓴 번호 줄에 흔들리지 않게)"""
    best = max(xs, key=lambda x: (sum(abs(y - x) < 0.4 * href for y in xs), -x))
    return float(np.median([y for y in xs if abs(y - best) < 0.4 * href]))


def _recover_missing(rows: list[dict], image: Image.Image, href: float, rot) -> list[dict]:
    """한 단 안에서 줄 간격이 갑자기 두 배인데 그 자리에 잉크가 있으면, OCR 이 놓친 줄 → 잘라서 다시 읽는다.
    (문단 사이 빈 줄은 잉크가 없으므로 건드리지 않는다)"""
    texts = [r for r in rows if r["kind"] == "text"]
    if len(texts) < 3:
        return rows
    diffs = [b["cy"] - a["cy"] for a, b in zip(texts, texts[1:])]
    pitch = statistics.median(diffs)
    if pitch <= 0:
        return rows
    cos, sin, cx, cy = rot
    unrot = lambda x, y: ((x - cx) * cos - (y - cy) * sin + cx, (x - cx) * sin + (y - cy) * cos + cy)  # noqa: E731
    x0 = min(r["x0"] for r in texts)
    x1 = max(r["x1"] for r in texts)
    h = statistics.median(r["h"] for r in texts)
    gray = image.convert("L")
    added = []
    for a, b in zip(texts, texts[1:]):
        d = b["cy"] - a["cy"]
        if not 1.6 * pitch < d < 2.5 * pitch:
            continue
        mid = a["cy"] + d / 2
        corners = [unrot(x, y) for x, y in ((x0 - 0.3 * h, mid - 0.62 * h), (x1 + 0.3 * h, mid - 0.62 * h),
                                            (x1 + 0.3 * h, mid + 0.62 * h), (x0 - 0.3 * h, mid + 0.62 * h))]
        xs, ys = [p[0] for p in corners], [p[1] for p in corners]
        box = (int(max(0, min(xs))), int(max(0, min(ys))), int(min(image.width, max(xs))), int(min(image.height, max(ys))))
        if box[2] - box[0] < h or box[3] - box[1] < 0.5 * h:
            continue
        crop = np.asarray(gray.crop(box), dtype=np.float32)
        if (crop < np.median(crop) - 60).mean() < 0.02:
            continue  # 빈 줄
        text, score = _rec_only(image.crop(box))
        if len(text) < 2 or score < 0.6:
            continue
        pts = [[round(p[0], 1), round(p[1], 1)] for p in corners]
        item = {"pts": pts, "text": text, "score": round(min(score, 0.84), 3),  # 복구한 줄은 검수에서 눈에 띄게
                "kind": "text", "x0": x0, "x1": x1, "y0": mid - h / 2, "y1": mid + h / 2, "h": h, "cy": mid}
        added.append(_merge_line([item]))
    return sorted(rows + added, key=lambda r: r["cy"]) if added else rows


def analyze_layout(boxes: list[dict], width: int, height: int, lang: str,
                   image: Image.Image | None = None, source: str = "ocr") -> dict:
    if not boxes:
        return {"angle": 0, "href": 0, "sections": 0, "rows": []}

    # 1) 기울기: 충분히 긴 상자 윗변 각도의 중앙값
    angles = []
    for b in boxes:
        (x0, y0), (x1, y1) = b["pts"][0], b["pts"][1]
        if x1 - x0 > 4 * abs(b["pts"][3][1] - y0) + 1:
            angles.append(math.atan2(y1 - y0, x1 - x0))
    angle = statistics.median(angles) if angles else 0.0
    cos, sin = math.cos(angle), math.sin(angle)
    cx, cy = width / 2, height / 2
    rot_y = lambda x, y: -(x - cx) * sin + (y - cy) * cos + cy  # noqa: E731

    items = []
    for b in boxes:
        pts = b["pts"]
        rx = [(x - cx) * cos + (y - cy) * sin + cx for x, y in pts]
        ry = [rot_y(x, y) for x, y in pts]
        h = (math.dist(pts[0], pts[3]) + math.dist(pts[1], pts[2])) / 2
        items.append({**b, "x0": min(rx), "x1": max(rx), "y0": min(ry), "y1": max(ry), "h": h, "cy": (min(ry) + max(ry)) / 2})

    # 2) 본문 글자 높이: 6자 이상 글상자 높이의 중앙값
    long_h = [it["h"] for it in items if len(it["text"]) >= 6]
    href = statistics.median(long_h or [it["h"] for it in items])

    # 3) 종류 판정
    def beside(it):  # 같은 줄에서 바로 옆에 붙은 다른 글상자가 있는가 (휜 줄이 두 조각 난 경우)
        return any(o is not it and _overlap(it["y0"], it["y1"], o["y0"], o["y1"]) > 0.3 * min(it["h"], o["h"])
                   and min(abs(o["x0"] - it["x1"]), abs(it["x0"] - o["x1"])) < 1.0 * href and len(o["text"]) >= 4
                   for o in items)

    for it in items:
        t = it["text"]
        w = it["x1"] - it["x0"]
        small = it["h"] < (0.82 if not HAN.search(t) else 0.72) * href
        has_han = bool(HAN.search(t))
        if small and (not has_han or it["score"] < 0.6):
            it["kind"] = "ruby"  # 후리가나·병음·그 조각 (후리가나에는 한자가 없다)
        elif (it["cy"] < height * 0.10 or it["cy"] > height * 0.90) and (len(t) <= 12 or DIGITS_ONLY.match(t)) \
                and not beside(it):
            it["kind"] = "edge"  # 머리글·쪽 번호
        elif it["cy"] < height * 0.22 and len(t) <= 30 and PAGE_HEADER.search(t) and not SENT_END.search(t):
            it["kind"] = "edge"  # '第2部 分野別 日本事情 141' 처럼 쪽 번호가 붙은 머리글
        elif it["h"] > 1.18 * href and 2 <= len(t) <= 30 and has_han and not SENT_END.search(t) \
                and w / len(t) > 0.7 * it["h"]:  # 큰 글자: 글자 폭도 커야 함 (휜 줄은 상자만 높다)
            it["kind"] = "title"
        else:
            it["kind"] = "text"

    body = [it for it in items if it["kind"] in ("text", "title")]
    rules = [rot_y((x0 + x1) / 2, y) for y, x0, x1 in detect_rules(image)]

    # 4) 띠(band): 세로로 겹치는 글상자 묶음 → 띠 안에서 가로 빈틈으로 덩어리(cluster)
    bands: list[dict] = []
    for it in sorted(body, key=lambda i: i["y0"]):
        best, best_ov = None, 0.0
        for bd in bands[-6:]:
            ov = _overlap(it["y0"], it["y1"], bd["y0"], bd["y1"]) / max(1.0, min(it["h"], bd["h"]))
            if ov > best_ov:
                best, best_ov = bd, ov
        if best is None or best_ov < 0.5:
            for bd in bands[-3:]:
                for o in bd["items"]:
                    ov = _overlap(it["y0"], it["y1"], o["y0"], o["y1"]) / max(1.0, min(it["h"], o["h"]))
                    if ov >= 0.2 and min(abs(o["x0"] - it["x1"]), abs(it["x0"] - o["x1"])) < 0.8 * href:
                        best, best_ov = bd, 1.0
        if best is not None and best_ov >= 0.5:
            best["items"].append(it)
            best["y0"], best["y1"] = min(best["y0"], it["y0"]), max(best["y1"], it["y1"])
        else:
            bands.append({"items": [it], "y0": it["y0"], "y1": it["y1"], "h": it["h"]})
    for bd in bands:
        clusters: list[dict] = []
        for it in sorted(bd["items"], key=lambda i: i["x0"]):
            if clusters and it["x0"] - clusters[-1]["x1"] < 1.5 * href:
                clusters[-1]["items"].append(it)
                clusters[-1]["x1"] = max(clusters[-1]["x1"], it["x1"])
            else:
                clusters.append({"items": [it], "x0": it["x0"], "x1": it["x1"]})
        bd["clusters"] = clusters

    # 5) 구역(section)과 단(column)
    sections: list[dict] = []

    def assign(sec, bd):
        used, out = set(), []
        for cl in bd["clusters"]:
            hits = [i for i, c in enumerate(sec["cols"])
                    if _overlap(cl["x0"], cl["x1"], c["x0"], c["x1"]) > 0.25 * min(cl["x1"] - cl["x0"], c["x1"] - c["x0"])]
            if len(hits) > 1 or (hits and hits[0] in used):
                return None  # 한 덩어리가 두 단에 걸치거나, 두 덩어리가 한 단에 들어감 → 구조가 바뀜
            if hits:
                used.add(hits[0])
            out.append(hits[0] if hits else None)
        return out

    for bd in bands:
        sec = sections[-1] if sections else None
        plan = None
        if sec is not None:
            ruled = any(sec["y1"] - 0.3 * href < ry < bd["y0"] + 0.3 * href for ry in rules)
            far = bd["y0"] - sec["y1"] > 3.0 * href
            plan = None if (ruled or far) else assign(sec, bd)
        if plan is None:
            sec = {"cols": [], "y1": bd["y1"]}
            sections.append(sec)
            plan = [None] * len(bd["clusters"])
        for cl, ci in zip(bd["clusters"], plan):
            if ci is None:
                sec["cols"].append({"x0": cl["x0"], "x1": cl["x1"], "items": list(cl["items"])})
            else:
                c = sec["cols"][ci]
                c["items"] += cl["items"]
                c["x0"], c["x1"] = min(c["x0"], cl["x0"]), max(c["x1"], cl["x1"])
        sec["y1"] = max(sec["y1"], bd["y1"])

    # 6) 읽는 순서: 구역 위→아래, 단 왼쪽→오른쪽, 줄 위→아래
    ordered: list[dict] = []
    columns: list[list[dict]] = []
    for si, sec in enumerate(sections):
        for ci, col in enumerate(sorted(sec["cols"], key=lambda c: c["x0"])):
            rows = []
            # 제목과 본문은 같은 줄이라도 따로
            for kind in ("title", "text"):
                rows += _lines([i for i in col["items"] if i["kind"] == kind])
            rows.sort(key=lambda r: r["cy"])
            if source == "ocr" and image is not None:
                rows = _recover_missing(rows, image, href, (cos, sin, cx, cy))
            for r in rows:
                r["sec"], r["col"] = si, ci
            columns.append(rows)
            ordered += rows

    # 7) 문단 나누기 (단마다 왼쪽·오른쪽 끝을 따로 잰다)
    gaps = [b["y0"] - a["y1"] for col in columns for a, b in zip(col, col[1:]) if a["kind"] == b["kind"] == "text"]
    gap_ref = statistics.median(gaps) if gaps else 0.6 * href
    prev_col_last = None
    for col in columns:
        texts = [r for r in col if r["kind"] == "text" and len(r["text"]) >= 6] or col
        # 기준 왼쪽 끝 = 가장 흔한 줄 시작 위치 (내어쓰기 교재는 항목 첫 줄이 왼쪽으로 튀어나온다)
        left = _common_left([r["x0"] for r in col if r["kind"] == "text"], href) if len(texts) >= 3 \
            else min(r["x0"] for r in col)
        right = float(np.percentile([r["x1"] for r in texts], 85)) if len(texts) >= 3 else max(r["x1"] for r in col)
        prev = None
        for r in col:
            r["indent"] = r["kind"] == "text" and r["x0"] > left + 0.7 * href
            outdent = r["kind"] == "text" and r["x0"] < left - 0.4 * href  # 25. 같은 항목 번호로 시작
            if prev is None:
                # 단의 첫 줄: 같은 구역의 앞 단에서 문장이 이어지면 문단을 나누지 않는다
                same_sec = prev_col_last is not None and prev_col_last["sec"] == r["sec"]
                br = not (same_sec and r["kind"] == "text" and prev_col_last["kind"] == "text"
                          and not r["indent"] and not _ends_sentence(prev_col_last["text"]))
            elif r["kind"] == "title" or prev["kind"] == "title":
                br = True
            else:
                prev_short = prev["x1"] < right - 1.5 * href
                wide_gap = (r["y0"] - prev["y1"]) > max(1.6 * gap_ref, gap_ref + 0.8 * href)
                br = (r["indent"] or outdent or prev_short or wide_gap) \
                    and not (r["kind"] == "text" and continues(prev["text"], r["text"]))
            r["br"] = bool(br)
            prev = r
        if col:
            prev_col_last = col[-1]

    # 8) 후리가나는 바로 아래 본문 줄 앞에, 머리글은 맨 앞, 쪽 번호 등은 맨 뒤
    ruby_rows = _lines([i for i in items if i["kind"] == "ruby"])
    edge_rows = _lines([i for i in items if i["kind"] == "edge"])
    slots: dict[int, list] = {}
    for rr in ruby_rows:
        best, best_d = len(ordered), None
        for k, r in enumerate(ordered):
            d = r["y0"] - rr["y1"]
            if -0.5 * href <= d <= 1.5 * href and _overlap(rr["x0"], rr["x1"], r["x0"], r["x1"]) > 0:
                if best_d is None or d < best_d:
                    best, best_d = k, d
        slots.setdefault(best, []).append(rr)
    final = [r for r in edge_rows if r["cy"] < height / 2]
    for k, r in enumerate(ordered):
        final += slots.get(k, [])
        final.append(r)
    final += slots.get(len(ordered), [])
    final += [r for r in edge_rows if r["cy"] >= height / 2]

    out = []
    if lang == "ja" and source == "ocr":
        from .ocrfix import fix_japanese
    body_idx = [i for i, r in enumerate(final) if r["kind"] in ("text", "title")]
    neighbors = {i: (body_idx[k - 1] if k > 0 else None, body_idx[k + 1] if k + 1 < len(body_idx) else None)
                 for k, i in enumerate(body_idx)}
    for i, r in enumerate(final):
        text, fixes = r["text"], []
        if lang == "ja" and source == "ocr" and r["kind"] in ("text", "title"):
            # 같은 문단의 앞뒤 줄 글자를 문맥으로 (줄 경계에 걸친 '講座や才|ンライン')
            p, n = neighbors[i]
            before = final[p]["text"][-2:] if p is not None and not r.get("br") else ""
            after = final[n]["text"][:2] if n is not None and not final[n].get("br") else ""
            text, fixes = fix_japanese(text, before, after)
        out.append({
            "id": i,
            "kind": r["kind"],
            "keep": r["kind"] in ("text", "title"),
            "br": r.get("br", False),
            "indent": r.get("indent", False),
            "text": text,
            "ocr": text,
            "raw": r["text"],
            "fixes": [[a, b] for _, a, b in fixes],
            "score": round(r["score"], 3),
            "boxes": [p["pts"] for p in r["parts"]],
        })
    return {"angle": round(math.degrees(angle), 2), "href": round(href, 1), "sections": len(sections),
            "columns": len(columns), "rules": len(rules), "source": source, "rows": out}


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
