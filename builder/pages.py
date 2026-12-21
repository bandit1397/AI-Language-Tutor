"""PDF·사진 → 페이지 이미지."""
from __future__ import annotations

from pathlib import Path
from typing import Iterator

import pymupdf
from PIL import Image, ImageOps

from .config import PAGE_LONG_SIDE

IMAGE_EXT = {".jpg", ".jpeg", ".png", ".bmp", ".webp", ".tif", ".tiff", ".heic"}


def _fit(img: Image.Image, long_side: int) -> Image.Image:
    img = img.convert("RGB")
    scale = long_side / max(img.size)
    if scale < 1:
        img = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
    return img


def iter_pages(inputs: list[Path]) -> Iterator[Image.Image]:
    """입력 파일들(PDF 여러 장, 사진 여러 장 섞여도 됨)을 순서대로 페이지 이미지로."""
    for path in inputs:
        ext = path.suffix.lower()
        if ext == ".pdf":
            with pymupdf.open(path) as doc:
                for page in doc:
                    # 휴대폰 스캔 PDF 는 보통 페이지 전체가 사진 한 장 → 원본 해상도 근처로 렌더링
                    zoom = min(4.0, PAGE_LONG_SIDE / max(page.rect.width, page.rect.height))
                    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
                    yield Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        elif ext in IMAGE_EXT:
            with Image.open(path) as im:
                yield _fit(ImageOps.exif_transpose(im), PAGE_LONG_SIDE)
        else:
            raise ValueError(f"지원하지 않는 파일 형식입니다: {path.name} (PDF 또는 사진 파일만 가능)")


def count_pages(inputs: list[Path]) -> int:
    n = 0
    for path in inputs:
        if path.suffix.lower() == ".pdf":
            with pymupdf.open(path) as doc:
                n += doc.page_count
        else:
            n += 1
    return n


def resize_for_pack(src: Path, dest: Path, long_side: int) -> tuple[int, int]:
    with Image.open(src) as im:
        img = _fit(im, long_side)
        img.save(dest, "JPEG", quality=80, optimize=True)
        return img.size
