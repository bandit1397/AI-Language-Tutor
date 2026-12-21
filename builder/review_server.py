"""OCR 검수 화면용 로컬 서버 (집 PC, 127.0.0.1 에서만 열림)."""
from __future__ import annotations

import json
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .config import LANG_NAMES
from .project import Project

UI = Path(__file__).parent / "review"
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8"}


def serve(project: Project, open_browser: bool = True, port: int = 0) -> None:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a):  # 콘솔을 조용하게
            pass

        def _send(self, body: bytes, ctype: str, status=HTTPStatus.OK):
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _json(self, data, status=HTTPStatus.OK):
            self._send(json.dumps(data, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", status)

        def _body(self):
            n = int(self.headers.get("Content-Length") or 0)
            return json.loads(self.rfile.read(n).decode("utf-8")) if n else {}

        def do_GET(self):
            path = self.path.split("?")[0]
            if path in ("/", "/index.html"):
                path = "/index.html"
            if path.startswith("/img/"):
                f = project.page_image(int(path[5:]))
                return self._send(f.read_bytes(), "image/jpeg") if f.exists() else self._json({"error": "없음"}, HTTPStatus.NOT_FOUND)
            if path == "/api/state":
                meta = project.meta
                pages = []
                for n in range(1, meta["pages"] + 1):
                    lay = project.layout(n) or {"rows": [], "w": 1, "h": 1}
                    pages.append({"n": n, "w": lay.get("w"), "h": lay.get("h"), "angle": lay.get("angle", 0),
                                  "reviewed": lay.get("reviewed", False), "source": lay.get("source", "ocr"),
                                  "columns": lay.get("columns", 1), "rows": lay["rows"]})
                return self._json({"meta": meta, "langName": LANG_NAMES.get(meta["lang"], meta["lang"]), "pages": pages})
            if path == "/api/sentences":
                return self._json(project.sentences())
            f = (UI / path.lstrip("/")).resolve()
            if f.is_file() and UI.resolve() in f.parents:
                return self._send(f.read_bytes(), TYPES.get(f.suffix, "application/octet-stream"))
            self._json({"error": "없음"}, HTTPStatus.NOT_FOUND)

        def do_PUT(self):
            if self.path.startswith("/api/page/"):
                n = int(self.path.rsplit("/", 1)[1])
                project.save_rows(n, self._body()["rows"])
                return self._json({"ok": True})
            self._json({"error": "없음"}, HTTPStatus.NOT_FOUND)

        def do_POST(self):
            if self.path == "/api/pack":
                try:
                    return self._json({"ok": True, **project.build_pack(progress=lambda m: None)})
                except Exception as e:  # noqa: BLE001
                    return self._json({"ok": False, "error": str(e)}, HTTPStatus.INTERNAL_SERVER_ERROR)
            if self.path == "/api/title":
                meta = project.meta
                meta["title"] = (self._body().get("title") or meta["title"]).strip()
                (project.dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
                return self._json({"ok": True})
            if self.path == "/api/quit":
                self._json({"ok": True})
                threading.Thread(target=httpd.shutdown, daemon=True).start()
                return
            self._json({"error": "없음"}, HTTPStatus.NOT_FOUND)

    httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    url = f"http://127.0.0.1:{httpd.server_address[1]}/"
    print(f"\n검수 화면: {url}")
    print("브라우저에서 검수를 마치고 [학습팩 만들기] → [끝내기]를 누르세요. (이 창에서 Ctrl+C 로도 끝낼 수 있습니다)")
    if open_browser:
        webbrowser.open(url)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
    print("검수 화면을 닫았습니다.")
