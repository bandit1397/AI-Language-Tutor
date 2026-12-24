"""학습팩 생성기 (집 PC).

    python -m builder new 교재.pdf [사진.jpg …] [--lang ja|zh] [--title 제목]
        → 페이지 이미지 준비 → OCR → 검수 화면 열기
    python -m builder review [작업ID]     검수 화면 다시 열기
    python -m builder pack 작업ID         검수 화면 없이 학습팩 만들기
    python -m builder ocr 작업ID [--force]
    python -m builder list
    python -m builder delete-pack 작업ID  학습팩 지우기
    python -m builder sample              시험용 촬영 교재 PDF 만들기
"""
from __future__ import annotations

import argparse
import sys
import os
import re
import time
import warnings
from pathlib import Path

warnings.filterwarnings("ignore", category=FutureWarning)

from .config import LANG_NAMES, SAMPLES, WORK  # noqa: E402


def _progress(msg: str) -> None:
    print("\r" + msg.ljust(60), end="", flush=True)


def _ask(prompt: str, default: str | None = None) -> str:
    try:
        v = input(prompt).strip()
    except EOFError:
        v = ""
    return v or (default or "")


def _ask_lang() -> str:
    while True:
        v = _ask("언어를 고르세요  1) 일본어  2) 중국어  : ")
        if v in ("1", "ja"):
            return "ja"
        if v in ("2", "zh"):
            return "zh"


def _pick_project(pid: str | None):
    from .project import Project

    if pid:
        return Project(pid)
    items = Project.list_all()
    if not items:
        sys.exit("작업이 없습니다. 먼저 PDF를 make-pack.bat 에 끌어다 놓으세요.")
    print("작업 목록:")
    for i, m in enumerate(items[:20], 1):
        print(f"  {i:2}) {m['title']}  [{LANG_NAMES.get(m['lang'])}, {m['pages']}쪽]  {m['id']}")
    v = _ask("번호를 고르세요 (Enter = 1): ", "1")
    return Project(items[int(v) - 1]["id"])


def _guess_lang(text: str) -> str | None:
    if re.search(r"[\u3040-\u30ff]", text):  # 히라가나·가타카나
        return "ja"
    if re.search(r"[\u4e00-\u9fff]", text):
        return "zh"
    return None


def _read_text_file(f: Path) -> str:
    raw = f.read_bytes()
    for enc in ("utf-8-sig", "utf-16", "cp932", "gb18030", "cp949"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace")


def _drain_lines(wait: float = 0.6) -> list[str]:
    """창에 여러 줄을 붙여 넣으면 input() 은 첫 줄만 읽는다 → 아직 남아 있는 줄을 모두 읽어 온다."""
    if os.name != "nt" or not sys.stdin.isatty():
        return []
    import msvcrt

    lines = []
    while True:
        t0 = time.time()
        while not msvcrt.kbhit() and time.time() - t0 < wait:
            time.sleep(0.02)
        if not msvcrt.kbhit():
            return lines
        try:
            lines.append(input())
        except EOFError:
            return lines


def _pasted_text(first: str) -> str:
    """경로 칸에 원문을 직접 붙여 넣은 경우: 남은 줄까지 합치고, 복사해 둔 원문이 더 완전하면 그것을 쓴다."""
    text = "\n".join([first] + _drain_lines())
    clip = _clipboard().replace("\r\n", "\n")
    squash = lambda x: re.sub(r"\s+", "", x)  # noqa: E731
    if clip and squash(text) and squash(text) in squash(clip) and len(squash(clip)) > len(squash(text)):
        return clip
    return text


def _new_from_text(a, text: str) -> None:
    """붙여 넣은 원문(또는 .txt) → 검수 없이 문장 나누기 → 음성·AI → 학습팩"""
    from .project import Project

    text = text.strip("\ufeff")
    if not text.strip():
        sys.exit("원문이 비어 있습니다. 원문을 복사한 뒤 다시 실행하세요.")
    lang = a.lang or _guess_lang(text)
    if lang:
        print(f"언어: {LANG_NAMES.get(lang)} (자동 판별)")
    else:
        lang = _ask_lang()
    first = re.sub(r"\s+", "", text)[:18]
    title = a.title or _ask(f"제목 (Enter = {first}…): ", first)
    proj = Project.create_text(text, lang, title)
    ss = proj.sentences()
    print(f"\n원문 {len(text.strip())}자 → {len(ss)}문장 · 작업 ID {proj.id}")
    for s in ss[:3]:
        print(f"  {s['text'][:60]}")
    if len(ss) > 3:
        print(f"  … (모두 {len(ss)}문장. 고치려면 open-review.bat)")
    _after_text(a, proj)


def cmd_new(a) -> None:
    from .project import Project
    from .review_server import serve

    files = [Path(f.strip('"')) for f in a.files]
    if not files:
        f = _ask("PDF·사진 파일 경로를 넣으세요 (Enter = 복사해 둔 원문 사용): ").strip('"')
        if not f:
            return _new_from_text(a, _clipboard())
        if not Path(f).exists() and _guess_lang(f):  # 원문을 이 칸에 바로 붙여 넣은 경우 (여러 줄)
            return _new_from_text(a, _pasted_text(f))
        files = [Path(f)]
    if len(files) == 1 and files[0].suffix.lower() in (".txt", ".text") and files[0].exists():
        return _new_from_text(a, _read_text_file(files[0]))
    missing = [f for f in files if not f.exists()]
    if not files or missing:
        sys.exit(f"파일을 찾을 수 없습니다: {', '.join(map(str, missing)) or '(없음)'}")
    lang = a.lang or _ask_lang()
    title = a.title or _ask(f"제목 (Enter = {files[0].stem}): ", files[0].stem)

    t0 = time.time()
    proj = Project.create(files, lang, title, progress=_progress)
    print()
    if proj.meta.get("text_layer_pages") and not a.ocr:
        print(f"디지털 PDF 입니다: {len(proj.meta['text_layer_pages'])}쪽은 OCR 대신 PDF 안의 글자를 그대로 씁니다. (--ocr 로 강제 OCR)")
    proj.run_ocr(use_text_layer=not a.ocr, progress=_progress)
    print(f"\n완료: {proj.meta['pages']}쪽, {time.time() - t0:.0f}초 · 작업 ID {proj.id}")
    if not a.no_review:
        serve(proj)
    _finish(a, proj, ask=not a.no_review)


def _after_text(a, proj) -> None:
    from .config import PACKS

    _finish(a, proj, ask=True)
    if not (PACKS / proj.id / "pack.json").exists():  # 음성·AI 를 건너뛰었거나 실패했으면 여기서 만든다
        r = proj.build_pack(progress=_progress)
        print(f"\n학습팩: {r['sentences']}문장 → {r['dir']}")


def _finish(a, proj, ask: bool) -> bool:
    """음성·AI 를 묻고 만든다. 학습팩을 새로 만들었으면 True"""
    na = 0 if a.no_audio else proj.audio_missing()
    do_audio = na and (a.audio or (ask and _ask(
        f"\n음성 MP3를 만들까요? {na}문장, 약 {max(1, round(na * 5 / 60))}분 (Y/n): ", "y").lower().startswith("y")))
    from . import gemini

    ni = 0 if a.no_ai else proj.ai_missing()
    what = "Gemini 해석·문법 설명·읽기 검증" if gemini.enabled() else "AI 한국어 해석(로컬)"
    mins = max(1, round(ni * (1 if gemini.enabled() else 25) / 60))
    do_ai = ni and (a.ai or (ask and _ask(
        f"{what}을 만들까요? {ni}문장, 약 {mins}분 (Y/n): ", "y").lower().startswith("y")))
    if do_audio:
        _run_audio(proj, rebuild=not do_ai)
    if do_ai:
        _run_ai(proj)
    return bool(do_audio or do_ai)


def _size(r: dict) -> str:
    return f"{r['pages']}쪽" if r.get("pages") else "원문"


def _run_audio(proj, rebuild: bool = True) -> None:
    from .tts import TTSError

    n = proj.audio_missing()
    if n:
        print(f"음성 MP3: {n}문장 (문장당 3~5초)")
        try:
            proj.run_audio(progress=_progress)
        except TTSError as e:
            print(f"\n{e}")
            return
        print()
    else:
        print("모든 문장에 음성이 이미 있습니다.")
    if rebuild:
        r = proj.build_pack(progress=_progress)
        print(f"\n학습팩(음성 포함): {_size(r)} · {r['sentences']}문장 → {r['dir']}")


def cmd_audio(a) -> None:
    _run_audio(_pick_project(a.id))


def _run_ai(proj) -> None:
    from . import gemini
    from .ai import AIError

    n = proj.ai_missing()
    if n:
        if gemini.enabled():
            try:
                m = gemini.check()
            except gemini.GeminiError as e:
                print(f"Gemini 를 쓸 수 없어 로컬 AI 로 합니다: {e}")
                os.environ["LT_AI"] = "local"
                return _run_ai(proj)
            print(f"Gemini({m.split('/')[-1]}) 해석·문법·읽기: {n}문장 (무료 등급 한도 때문에 천천히 보냅니다. 중간에 멈춰도 이어서 합니다)")
            print("  ※ 교재 문장만 구글로 보냅니다. 무료 등급은 입력이 구글 서비스 개선에 쓰일 수 있습니다.")
        else:
            print(f"AI 한국어 해석: {n}문장 (문장당 15~25초. 창을 닫아도 다음에 다시 실행하면 이어서 합니다)")
        try:
            proj.run_ai(progress=_progress)
        except (AIError, gemini.GeminiError) as e:
            print(f"\n{e}")
            print("지금까지 받은 결과로 학습팩을 만듭니다.")
        print()
    else:
        print("모든 문장에 AI 해석이 이미 있습니다.")
    r = proj.build_pack(progress=_progress)
    print(f"\n학습팩(해석 포함): {_size(r)} · {r['sentences']}문장 → {r['dir']}")


def cmd_review(a) -> None:
    from .review_server import serve

    serve(_pick_project(a.id), open_browser=not a.no_browser, port=a.port)


def cmd_pack(a) -> None:
    proj = _pick_project(a.id)
    r = proj.build_pack(progress=_progress)
    print(f"\n학습팩: {_size(r)} · {r['sentences']}문장 → {r['dir']}")


def cmd_ai(a) -> None:
    _run_ai(_pick_project(a.id))


def _clean_key(s: str) -> str:
    """붙여 넣은 글에서 키만: 제어 문자·공백·따옴표 제거"""
    s = "".join(c for c in (s or "") if c.isprintable() and not c.isspace()).strip("'\"")
    if ":" in s and not s.startswith("AIza"):  # "key: xxxx" 처럼 붙여 넣은 경우
        s = s.rsplit(":", 1)[-1]
    return s


def _clipboard() -> str:
    import subprocess

    try:
        r = subprocess.run(["powershell", "-NoProfile", "-Command",
                            "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw"],
                           capture_output=True, text=True, encoding="utf-8", timeout=15)
        return r.stdout or ""
    except Exception:  # noqa: BLE001
        return ""


def cmd_gemini_key(a) -> None:
    from . import gemini

    f = gemini.KEY_FILE
    if a.remove:
        f.unlink(missing_ok=True)
        print("저장한 Gemini 키를 지웠습니다. 이제 로컬 AI(Gemma)를 씁니다.")
        return
    if gemini.api_key():
        print("저장된 키로 연결을 확인합니다...")
        try:
            print(f"연결 성공 · 모델 {gemini.check().split('/')[-1]}")
        except gemini.GeminiError as e:
            print(f"연결 실패: {e}")
        if not _ask("키를 새로 넣을까요? (y/N): ", "n").lower().startswith("y"):
            return
    print("1) https://aistudio.google.com/apikey 에서 키 옆의 복사 아이콘을 누릅니다.")
    print("2) 여기서 그냥 Enter 를 누르면 복사해 둔 키를 가져옵니다. (직접 붙여 넣으려면 마우스 오른쪽 클릭 후 Enter)")
    typed = input("API 키 (Enter = 복사한 키 사용): ")
    k = _clean_key(typed) or _clean_key(_clipboard())
    if not k:
        print("키를 찾지 못했습니다. 키를 다시 복사한 뒤 이 창을 다시 실행하세요.")
        return
    # 키 형식은 구글이 바꿀 수 있으므로(AIza… 외의 새 형식) 길이·글자만 보고, 맞는지는 실제 연결로 확인한다
    if not (20 <= len(k) <= 300 and k.isascii() and re.fullmatch(r"[0-9A-Za-z_\-.~+/=]+", k)):
        print(f"API 키로 보이지 않습니다 ({len(k)}자). 키를 다시 복사한 뒤 이 창을 다시 실행하세요. 저장하지 않았습니다.")
        return
    print(f"키 확인: {k[:6]}…{k[-4:]} ({len(k)}자)")
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(k, encoding="utf-8")
    gemini.model.cache_clear()
    try:
        print(f"저장했습니다 · 연결 성공 · 모델 {gemini.check().split('/')[-1]}")
    except gemini.GeminiError as e:
        print(f"저장했지만 연결에 실패했습니다: {e}")


def cmd_ocr(a) -> None:
    proj = _pick_project(a.id)
    proj.run_ocr(force=a.force, use_text_layer=not a.ocr, progress=_progress)
    print("\n완료")


def cmd_list(a) -> None:
    from .project import Project

    for m in Project.list_all():
        print(f"{m['id']}  {m['title']}  [{LANG_NAMES.get(m['lang'])}, {m['pages']}쪽]")
    print(f"(작업 폴더: {WORK})")


def cmd_delete_pack(a) -> None:
    """학습팩 지우기. ID 없이 실행하면 목록에서 번호로 고른다 (delete-pack.bat)."""
    import json
    import shutil

    from .config import PACKS
    from .project import write_pack_index

    ids = list(a.id or [])
    if not ids:
        packs = sorted((json.loads((d / "pack.json").read_text(encoding="utf-8")) for d in PACKS.iterdir()
                        if (d / "pack.json").exists()), key=lambda p: p.get("built", ""), reverse=True) if PACKS.exists() else []
        if not packs:
            print("지울 학습팩이 없습니다.")
            return
        print("학습팩 목록 (최근 것부터):")
        for i, p in enumerate(packs, 1):
            size = "원문" if p.get("kind") == "text" else f"{len(p['pages'])}쪽"
            print(f"  {i:2}) {p['title'][:40]}  [{LANG_NAMES.get(p['lang'])}, {size}, {len(p['sentences'])}문장]  {p['id']}")
        v = _ask("지울 번호 (여러 개는 1,3 처럼 · Enter = 취소): ")
        try:
            ids = [packs[int(x) - 1]["id"] for x in re.split(r"[,\s]+", v) if x]
        except (ValueError, IndexError):
            sys.exit("번호가 잘못되었습니다. 지우지 않았습니다.")
        if not ids:
            print("취소했습니다.")
            return
        names = {p["id"]: p["title"] for p in packs}
        print("\n지울 학습팩:")
        for pid in ids:
            print(f"  - {names[pid][:40]}  {pid}")
        if not _ask("정말 지울까요? (y/N): ", "n").lower().startswith("y"):
            print("취소했습니다.")
            return
        a.work = _ask("작업 자료(원본 사진·인식 결과·해석, D:\\LanguageTutor\\work)도 지울까요? 지우면 다시 만들 수 없습니다 (y/N): ",
                      "n").lower().startswith("y")
    for pid in ids:
        d = PACKS / pid
        if (d / "pack.json").exists():
            shutil.rmtree(d)
            print(f"학습팩을 지웠습니다: {pid}")
        else:
            print(f"학습팩이 없습니다: {pid}")
        w = WORK / pid
        if a.work and (w / "meta.json").exists():
            shutil.rmtree(w)
            print(f"  작업 자료도 지웠습니다: {w}")
        elif w.exists():
            print("  (작업 자료는 남아 있어 open-review.bat → [학습팩 만들기] 로 다시 만들 수 있습니다)")
    write_pack_index()
    print("\n사무실 PC 에는 packs 폴더를 다시 복사하면 목록에서 빠집니다.")


def cmd_sample(a) -> None:
    from .sample import make_samples

    for p in make_samples(SAMPLES):
        print(p)


def main(argv=None) -> None:
    ap = argparse.ArgumentParser(prog="builder", description="휴대폰 촬영 교재 → 오프라인 학습팩")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("new", help="PDF/사진으로 새 학습팩 작업 시작")
    p.add_argument("files", nargs="*")
    p.add_argument("--lang", choices=["ja", "zh"])
    p.add_argument("--title")
    p.add_argument("--no-review", action="store_true")
    p.add_argument("--ocr", action="store_true", help="디지털 PDF 라도 PDF 글자 대신 OCR 사용")
    p.add_argument("--ai", action="store_true", help="묻지 않고 AI 한국어 해석까지 만들기")
    p.add_argument("--no-ai", action="store_true", help="AI 해석을 만들지 않기")
    p.add_argument("--audio", action="store_true", help="묻지 않고 음성 MP3까지 만들기")
    p.add_argument("--no-audio", action="store_true", help="음성을 만들지 않기")
    p.set_defaults(fn=cmd_new)
    p = sub.add_parser("review", help="검수 화면 열기")
    p.add_argument("id", nargs="?")
    p.add_argument("--no-browser", action="store_true")
    p.add_argument("--port", type=int, default=0)
    p.set_defaults(fn=cmd_review)
    p = sub.add_parser("pack", help="학습팩 만들기")
    p.add_argument("id", nargs="?")
    p.set_defaults(fn=cmd_pack)
    p = sub.add_parser("audio", help="문장 음성 MP3 만들고 학습팩 다시 만들기 (VOICEVOX / Kokoro)")
    p.add_argument("id", nargs="?")
    p.set_defaults(fn=cmd_audio)
    p = sub.add_parser("ai", help="AI 해석(+Gemini 키가 있으면 문법 설명·읽기 검증) 만들고 학습팩 다시 만들기")
    p.add_argument("id", nargs="?")
    p.set_defaults(fn=cmd_ai)
    p = sub.add_parser("gemini-key", help="Gemini API 키 저장/확인/삭제 (D:\\LanguageTutor\\gemini_api_key.txt)")
    p.add_argument("--remove", action="store_true", help="저장한 키 지우기")
    p.set_defaults(fn=cmd_gemini_key)
    p = sub.add_parser("ocr", help="OCR 다시 하기")
    p.add_argument("id", nargs="?")
    p.add_argument("--force", action="store_true")
    p.add_argument("--ocr", action="store_true", help="PDF 글자 대신 OCR 사용")
    p.set_defaults(fn=cmd_ocr)
    sub.add_parser("list", help="작업 목록").set_defaults(fn=cmd_list)
    p = sub.add_parser("delete-pack", help="viewer/packs 에서 학습팩 지우기 (ID 없으면 목록에서 고르기)")
    p.add_argument("id", nargs="*")
    p.add_argument("--work", action="store_true", help="작업 자료(D:\\LanguageTutor\\work)도 지우기")
    p.set_defaults(fn=cmd_delete_pack)
    sub.add_parser("sample", help="시험용 PDF 만들기").set_defaults(fn=cmd_sample)
    a = ap.parse_args(argv)
    a.fn(a)


if __name__ == "__main__":
    main()
