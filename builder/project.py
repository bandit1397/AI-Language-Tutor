"""작업 프로젝트 (D:\\LanguageTutor\\work\\<id>) 와 학습팩 생성.

work/<id>/
  meta.json            제목·언어·원본 파일·페이지 수
  pages/p001.jpg       OCR 용 페이지 이미지
  layout/p001.json     OCR 결과 + 검수 내용(줄별 text/keep/br)

viewer/packs/<id>/     사무실로 가져가는 학습팩
  pack.js              window.__LT_PACK[id] = {...}   (file:// 에서 <script> 로 읽힘)
  pack.json            같은 내용 (도구용)
  p001.jpg             원본 사진 (축소)
viewer/packs/index.js  학습팩 목록
"""
from __future__ import annotations

import json
import shutil
from datetime import datetime
from pathlib import Path
from typing import Callable

from .config import PACK_LONG_SIDE, PACKS, WORK
from .ocr import _ends_sentence, analyze_layout, continues, recognize, split_sentences
from .pages import count_pages, iter_pages, resize_for_pack

PACK_FORMAT = 1


def _read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _write(path: Path, data) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)


class Project:
    def __init__(self, pid: str):
        self.id = pid
        self.dir = WORK / pid
        if not (self.dir / "meta.json").exists():
            raise FileNotFoundError(f"작업을 찾을 수 없습니다: {pid}")

    # ------------------------------------------------------------ 생성·목록
    @classmethod
    def create(cls, inputs: list[Path], lang: str, title: str, progress: Callable[[str], None] = print) -> "Project":
        base = datetime.now().strftime("%Y%m%d-%H%M%S")
        pid, k = f"{base}-{lang}", 2
        while (WORK / pid).exists():
            pid, k = f"{base}{k}-{lang}", k + 1
        d = WORK / pid
        (d / "pages").mkdir(parents=True)
        (d / "layout").mkdir()
        total = count_pages(inputs)
        n = 0
        text_pages = []
        for img, text_boxes in iter_pages(inputs):
            n += 1
            progress(f"페이지 이미지 준비 {n}/{total}")
            img.save(d / "pages" / f"p{n:03d}.jpg", "JPEG", quality=90)
            if text_boxes:
                _write(d / "pages" / f"p{n:03d}.text.json", text_boxes)
                text_pages.append(n)
        _write(d / "meta.json", {
            "id": pid, "title": title, "lang": lang, "created": datetime.now().isoformat(timespec="seconds"),
            "sources": [p.name for p in inputs], "pages": n, "text_layer_pages": text_pages,
        })
        return cls(pid)

    @classmethod
    def create_text(cls, text: str, lang: str, title: str) -> "Project":
        """복사해 붙여 넣은 원문(또는 .txt)으로 작업을 만든다. 사진·OCR 없이 한 '쪽'으로 다룬다."""
        rows = text_rows(text)
        if not rows:
            raise ValueError("원문에 글자가 없습니다.")
        base = datetime.now().strftime("%Y%m%d-%H%M%S")
        pid, k = f"{base}-{lang}", 2
        while (WORK / pid).exists():
            pid, k = f"{base}{k}-{lang}", k + 1
        d = WORK / pid
        (d / "pages").mkdir(parents=True)
        (d / "layout").mkdir()
        (d / "source.txt").write_text(text, encoding="utf-8")
        _write(d / "layout" / "p001.json", {"page": 1, "w": 1, "h": 1, "rows": rows, "reviewed": False, "source": "text"})
        _write(d / "meta.json", {
            "id": pid, "title": title, "lang": lang, "created": datetime.now().isoformat(timespec="seconds"),
            "sources": ["(붙여 넣은 원문)"], "pages": 1, "text_layer_pages": [], "kind": "text",
        })
        return cls(pid)

    @staticmethod
    def list_all() -> list[dict]:
        if not WORK.exists():
            return []
        out = []
        for d in sorted(WORK.iterdir(), reverse=True):
            if (d / "meta.json").exists():
                out.append(_read(d / "meta.json"))
        return out

    @property
    def meta(self) -> dict:
        return _read(self.dir / "meta.json")

    def page_image(self, n: int) -> Path:
        return self.dir / "pages" / f"p{n:03d}.jpg"

    def layout_path(self, n: int) -> Path:
        return self.dir / "layout" / f"p{n:03d}.json"

    def layout(self, n: int) -> dict | None:
        p = self.layout_path(n)
        return _read(p) if p.exists() else None

    # ------------------------------------------------------------ OCR
    def run_ocr(self, force: bool = False, use_text_layer: bool = True, progress: Callable[[str], None] = print) -> None:
        from PIL import Image

        meta = self.meta
        for n in range(1, meta["pages"] + 1):
            if self.layout_path(n).exists() and not force:
                continue
            text_json = self.dir / "pages" / f"p{n:03d}.text.json"
            with Image.open(self.page_image(n)) as img:
                img.load()
                if use_text_layer and text_json.exists():
                    progress(f"PDF 글자 읽기 {n}/{meta['pages']} 쪽")
                    boxes, source = _read(text_json), "pdf"
                else:
                    progress(f"글자 인식(OCR) {n}/{meta['pages']} 쪽")
                    boxes, source = recognize(img), "ocr"
                lay = analyze_layout(boxes, img.width, img.height, meta["lang"], image=img, source=source)
                lay.update({"page": n, "w": img.width, "h": img.height, "reviewed": False})
            _write(self.layout_path(n), lay)
        self.link_pages()

    def link_pages(self) -> None:
        """쪽이 바뀌어도 문장이 이어지면 문단을 나누지 않는다 (들여쓰기 없고 앞 쪽이 문장 중간에서 끝난 경우)."""
        prev_text = None
        for n in range(1, self.meta["pages"] + 1):
            lay = self.layout(n)
            if not lay:
                continue
            body = [r for r in lay["rows"] if r["keep"] and r["kind"] in ("text", "title")]
            if body and prev_text is not None and not lay.get("reviewed"):
                first = body[0]
                if first["kind"] == "text" and not first.get("indent"):
                    first["br"] = _ends_sentence(prev_text)
                    _write(self.layout_path(n), lay)
            if body:
                prev_text = body[-1]["text"]

    # ------------------------------------------------------------ 검수 저장
    def save_rows(self, n: int, rows: list[dict]) -> None:
        lay = self.layout(n)
        old = {r["id"]: r for r in lay["rows"]}
        out = []
        for r in rows:
            base = old.get(r.get("id"), {"id": r.get("id"), "kind": "text", "ocr": "", "score": 1.0, "boxes": []})
            base.update({k: r[k] for k in ("text", "keep", "br") if k in r})
            if "kind" in r and r["kind"] in ("text", "title", "ruby", "edge"):
                base["kind"] = r["kind"]
            out.append(base)
        lay["rows"] = out
        lay["reviewed"] = True
        _write(self.layout_path(n), lay)

    # ------------------------------------------------------------ 문단·문장
    def sentences(self) -> list[dict]:
        meta = self.meta
        paras: list[dict] = []  # {kind, chunks: [(page, text)]}
        for n in range(1, meta["pages"] + 1):
            lay = self.layout(n)
            if not lay:
                continue
            auto = not lay.get("reviewed")  # 검수에서 직접 고친 쪽은 그대로 둔다
            for r in lay["rows"]:
                t = (r.get("text") or "").strip()
                if not r.get("keep") or not t:
                    continue
                kind = r.get("kind", "text")
                br = r.get("br")
                if br and auto and paras and kind == "text" == paras[-1]["kind"] \
                        and continues(paras[-1]["chunks"][-1][1], t):
                    br = False  # 예전에 OCR 한 쪽: 문장 중간 줄바꿈은 문단 나누기가 아니다
                if br or not paras or kind == "title" or paras[-1]["kind"] == "title":
                    paras.append({"kind": kind, "chunks": [(n, t)]})
                else:
                    prev = paras[-1]["chunks"][-1][1]
                    sep = " " if prev[-1:].isascii() and prev[-1:].isalnum() and t[:1].isascii() and t[:1].isalnum() else ""
                    paras[-1]["chunks"].append((n, sep + t))
        out = []
        for pi, p in enumerate(paras):
            text = "".join(c[1] for c in p["chunks"])
            # 글자 위치 → 쪽 번호
            starts, pos = [], 0
            for page, chunk in p["chunks"]:
                starts.append((pos, page))
                pos += len(chunk)
            cursor = 0
            for s in split_sentences(text):
                at = text.find(s, cursor)
                cursor = at + len(s) if at >= 0 else cursor
                page = next((pg for st, pg in reversed(starts) if st <= max(at, 0)), p["chunks"][0][0])
                out.append({"id": f"s{len(out) + 1:04d}", "page": page, "para": pi, "kind": p["kind"], "text": s})
        return out

    # ------------------------------------------------------------ AI 해석
    @property
    def ai_path(self) -> Path:
        return self.dir / "ai.json"

    def ai_cache(self) -> dict:
        """문장 → 한국어 해석. Gemini 결과가 있으면 그것을 우선한다."""
        ko = dict((_read(self.ai_path) if self.ai_path.exists() else {}).get("ko", {}))
        for k, g in self.gemini_cache().items():
            if g.get("ko"):
                ko[k] = g["ko"]
        return ko

    @property
    def gemini_path(self) -> Path:
        return self.dir / "gemini.json"

    def gemini_cache(self) -> dict:
        return (_read(self.gemini_path) if self.gemini_path.exists() else {}).get("items", {})

    def run_ai(self, progress: Callable[[str], None] = print) -> int:
        """Gemini 키가 있으면 Gemini(해석+문법+읽기), 없으면 로컬 AI(해석만)"""
        from . import ai, gemini

        if gemini.enabled():
            sents = self.sentences()
            cache = self.gemini_cache()
            before = len(cache)
            gemini.analyze_sentences(sents, self.meta["lang"], cache,
                                     lambda c: _write(self.gemini_path, {"items": c}), progress)
            return len(cache) - before
        sents = self.sentences()
        cache = self.ai_cache()
        before = len(cache)
        save = lambda c: _write(self.ai_path, {"model": ai.MODEL, "ko": c})  # noqa: E731
        ai.translate_sentences(sents, self.meta["lang"], cache, save, progress)
        return len(cache) - before

    def ai_missing(self) -> int:
        from . import ai

        from . import gemini

        if gemini.enabled():
            g = self.gemini_cache()
            return sum(1 for s in self.sentences() if ai._worth(s["text"]) and
                       (ai.key(s["text"]) not in g or "lite" in g[ai.key(s["text"])].get("model", "")))
        cache = self.ai_cache()
        return sum(1 for s in self.sentences() if ai.key(s["text"]) not in cache and ai._worth(s["text"]))

    # ------------------------------------------------------------ 음성
    def run_audio(self, progress: Callable[[str], None] = print) -> int:
        from . import tts

        return len(tts.make_audio(self.sentences(), self.meta["lang"], self.dir / "audio", progress=progress))

    def audio_missing(self) -> int:
        from . import tts

        return tts.missing(self.sentences(), self.meta["lang"], self.dir / "audio")

    # ------------------------------------------------------------ 학습팩
    def build_pack(self, progress: Callable[[str], None] = print) -> dict:
        meta = self.meta
        dest = PACKS / self.id
        if dest.exists():
            shutil.rmtree(dest)
        dest.mkdir(parents=True)
        pages = []
        for n in range(1, meta["pages"] + 1):
            if not self.page_image(n).exists():  # 붙여 넣은 원문: 사진 없음
                continue
            progress(f"원본 사진 넣는 중 {n}/{meta['pages']}")
            w, h = resize_for_pack(self.page_image(n), dest / f"p{n:03d}.jpg", PACK_LONG_SIDE)
            pages.append({"n": n, "img": f"p{n:03d}.jpg", "w": w, "h": h})
        sentences = self.sentences()
        from .ai import clean, key

        ko = self.ai_cache()
        gem = self.gemini_cache()
        if meta["lang"] == "ja":
            from . import yomi

            if yomi.available():
                progress("일본어 읽기 보정 (Sudachi · UniDic)")
                for s in sentences:
                    s["yomi"] = yomi.readings(s["text"])
        for s in sentences:
            k = key(s["text"])
            if k in ko:
                s["ko"] = clean(ko[k])
            g = gem.get(k)
            if g:
                if g.get("grammar"):
                    s["grammar"] = g["grammar"]
                if g.get("ocr"):
                    s["ocr"] = g["ocr"]
                if g.get("yomi") and meta["lang"] == "ja":
                    s.setdefault("yomi", {})["g"] = g["yomi"]
                s["ai"] = "gemini"
        # 이미 만들어 둔 음성 MP3 를 학습팩에 복사 (a/s0001.mp3)
        from . import tts

        voice = tts.voice_for(meta["lang"])
        audio_n = 0
        for s in sentences:
            f = self.dir / "audio" / f"{tts.audio_key(s['text'], voice[1])}.mp3"
            if f.exists():
                (dest / "a").mkdir(exist_ok=True)
                shutil.copyfile(f, dest / "a" / f"{s['id']}.mp3")
                s["audio"] = f"a/{s['id']}.mp3"
                audio_n += 1
        pack = {
            "format": PACK_FORMAT, "id": self.id, "title": meta["title"], "lang": meta["lang"], "kind": meta.get("kind", "photo"),
            "created": meta["created"], "built": datetime.now().isoformat(timespec="seconds"),
            "pages": pages, "sentences": sentences,
            "audio_credit": voice[2] if audio_n else "",
        }
        _write(dest / "pack.json", pack)
        (dest / "pack.js").write_text(
            "(window.__LT_PACK=window.__LT_PACK||{})[" + json.dumps(self.id) + "]=" + json.dumps(pack, ensure_ascii=False) + ";\n",
            encoding="utf-8")
        write_pack_index()
        return {"id": self.id, "dir": str(dest), "pages": len(pages), "sentences": len(sentences)}


def text_rows(text: str) -> list[dict]:
    """붙여 넣은 원문 → 검수 화면과 같은 줄 목록.
    빈 줄·들여쓰기(　)·짧게 끝난 줄 뒤에서 문단을 나누고, 문장 중간에서 바뀐 줄은 이어 붙인다 (continues)."""
    lines = [ln.rstrip() for ln in text.replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    width = max((len(ln.strip()) for ln in lines), default=0)
    rows, blank = [], True
    for ln in lines:
        t = ln.strip(" \t\u3000")
        if not t:
            blank = True
            continue
        indent = ln[:1] in ("\u3000", " ", "\t")
        prev = rows[-1]["text"] if rows else ""
        short = rows and _ends_sentence(prev) and len(prev) < 0.8 * width
        br = blank or indent or bool(short)
        rows.append({"id": f"r{len(rows) + 1:03d}", "kind": "text", "keep": True, "br": bool(br), "text": t,
                     "ocr": t, "score": 1.0, "boxes": []})
        blank = False
    return rows


def write_pack_index() -> list[dict]:
    PACKS.mkdir(parents=True, exist_ok=True)
    items = []
    for d in sorted(PACKS.iterdir()):
        pj = d / "pack.json"
        if d.is_dir() and pj.exists():
            p = _read(pj)
            items.append({"id": p["id"], "title": p["title"], "lang": p["lang"], "built": p["built"],
                          "pages": len(p["pages"]), "sentences": len(p["sentences"]), "kind": p.get("kind", "photo")})
    (PACKS / "index.js").write_text("window.__LT_PACK_INDEX=" + json.dumps(items, ensure_ascii=False) + ";\n", encoding="utf-8")
    notes = PACKS / "notes.js"  # 학습자 수정란 (학습 화면이 직접 쓴다) — 없을 때만 빈 파일을 만들고, 있으면 절대 건드리지 않는다
    if not notes.exists():
        notes.write_text('window.__LT_NOTES={"packs":{}};\n', encoding="utf-8")
    return items
