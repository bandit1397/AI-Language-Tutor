// OCR 검수 화면
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const LOW = 0.85;
const KIND = { text: "본문", title: "제목", ruby: "후리가나·작은 글", edge: "머리글·쪽 번호" };

let S = null;      // 서버 상태
let cur = 1;       // 현재 쪽
let sel = null;    // 선택한 줄 id
let saveTimer = null;
let dirty = false;

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || r.statusText);
  return data;
}
const page = () => S.pages[cur - 1];
const isLow = (r) => r.keep && r.score < LOW && r.text === r.ocr;

function message(text, err = false) {
  const m = $("#msg");
  m.hidden = !text;
  m.className = "msg" + (err ? " err" : "");
  m.textContent = text || "";
}

// ---------------------------------------------------------------- 저장
function scheduleSave() {
  dirty = true;
  page().reviewed = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 500);
}
async function flush() {
  clearTimeout(saveTimer);
  if (!dirty) return;
  dirty = false;
  const p = page();
  await api("PUT", `/api/page/${p.n}`, { rows: p.rows.map(({ id, text, keep, br, kind }) => ({ id, text, keep, br, kind })) });
  renderPages();
  renderPreview();
}

// ---------------------------------------------------------------- 그리기
function renderPages() {
  $("#pages").innerHTML = S.pages.map((p) =>
    `<button data-n="${p.n}" class="${p.n === cur ? "on" : ""} ${p.reviewed ? "done" : ""} ${p.rows.some(isLow) ? "warn" : ""}"
      title="${p.reviewed ? "검수함" : "아직 검수 안 함"}${p.rows.some(isLow) ? " · 확인이 필요한 줄 있음" : ""}">${p.n}</button>`).join("");
}

function renderPhoto() {
  const p = page();
  $("#page-img").src = `/img/${p.n}`;
  const svg = $("#overlay");
  svg.setAttribute("viewBox", `0 0 ${p.w} ${p.h}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.innerHTML = p.rows.flatMap((r) => r.boxes.map((b) => {
    const cls = [r.keep ? r.kind : "off", isLow(r) ? "low" : "", r.id === sel ? "sel" : ""].join(" ");
    return `<polygon data-id="${r.id}" class="${cls}" points="${b.map((pt) => pt.join(",")).join(" ")}"><title>${esc(r.text)}</title></polygon>`;
  })).join("");
}

function renderRows(focusId) {
  const p = page();
  const show = $("#show-hidden").checked;
  const hidden = p.rows.filter((r) => !r.keep).length;
  $("#hidden-count").textContent = `(${hidden})`;
  $("#page-label").textContent = `${p.n} / ${S.pages.length}쪽` +
    (p.source === "pdf" ? " · PDF 안의 글자 사용 (OCR 아님)" : "") + (p.columns > 1 ? ` · 단/칸 ${p.columns}개 감지` : "");
  $("#row-list").innerHTML = p.rows.map((r) => {
    const cls = ["row", r.keep ? "" : "off", !r.keep && !show ? "hide" : "", r.keep && r.br ? "para" : "", isLow(r) ? "low" : "", r.kind === "title" ? "title" : "", r.id === sel ? "sel" : ""].join(" ");
    const added = !r.ocr && !r.boxes.length;
    return `<li class="${cls}" data-id="${r.id}">
      <button class="br ${r.br ? "on" : ""}" title="여기서 새 문단 시작" ${r.keep ? "" : "disabled"}>¶</button>
      <input type="checkbox" class="keep" ${r.keep ? "checked" : ""} title="학습팩에 넣기">
      <input class="text" lang="${S.meta.lang === "ja" ? "ja" : "zh-CN"}" value="${esc(r.text)}" spellcheck="false">
      <span class="meta">
        <select class="kind" title="줄 종류">${Object.entries(KIND).map(([k, v]) => `<option value="${k}" ${k === r.kind ? "selected" : ""}>${v}</option>`).join("")}</select>
        <span class="score ${r.score < LOW ? "low" : ""}" title="인식 확신도">${Math.round(r.score * 100)}%</span>
        ${r.fixes?.length ? `<span class="fix" title="OCR 자동 교정: ${esc(r.fixes.map(([a, b]) => a + "→" + b).join(", "))}&#10;원래 인식: ${esc(r.raw)}">교정 ${r.fixes.length}</span>` : ""}
        ${r.text !== r.ocr && !added ? `<button class="undo" title="OCR 원래 글자로 되돌리기">↺</button>` : ""}
        ${added ? `<button class="del" title="추가한 줄 지우기">✕</button>` : ""}
      </span></li>`;
  }).join("");
  if (focusId != null) $(`.row[data-id="${focusId}"] input.text`)?.focus();
}

async function renderPreview() {
  const list = await api("GET", "/api/sentences");
  const mine = list.filter((s) => s.page === page().n);
  $("#sent-count").textContent = `(${mine.length}문장 · 전체 ${list.length}문장)`;
  let lastPara = null;
  $("#preview").innerHTML = mine.map((s) => {
    const cls = [s.para !== lastPara ? "para" : "", s.kind === "title" ? "title" : ""].join(" ");
    lastPara = s.para;
    return `<li class="${cls}" lang="${S.meta.lang === "ja" ? "ja" : "zh-CN"}">${esc(s.text)}</li>`;
  }).join("") || `<li class="hint">문장이 없습니다.</li>`;
}

async function go(n) {
  if (n < 1 || n > S.pages.length) return;
  await flush();
  cur = n;
  sel = null;
  renderPages();
  renderPhoto();
  renderRows();
  renderPreview();
  $("#photo-scroll").scrollTop = 0;
}

function select(id, scrollPhoto) {
  sel = id;
  document.querySelectorAll(".row.sel").forEach((x) => x.classList.remove("sel"));
  document.querySelectorAll("#overlay polygon.sel").forEach((x) => x.classList.remove("sel"));
  $(`.row[data-id="${id}"]`)?.classList.add("sel");
  document.querySelectorAll(`#overlay polygon[data-id="${id}"]`).forEach((x) => x.classList.add("sel"));
  if (scrollPhoto) {
    const poly = $(`#overlay polygon[data-id="${id}"]`);
    if (poly) {
      const box = poly.getBoundingClientRect();
      const sc = $("#photo-scroll");
      const top = box.top - sc.getBoundingClientRect().top + sc.scrollTop;
      sc.scrollTo({ top: top - sc.clientHeight / 3, behavior: "smooth" });
    }
  }
}

// ---------------------------------------------------------------- 이벤트
function rowOf(el) {
  const li = el.closest(".row");
  return li ? page().rows.find((r) => String(r.id) === li.dataset.id) : null;
}

function bind() {
  $("#pages").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) go(+b.dataset.n); });
  $("#show-hidden").addEventListener("change", () => renderRows());
  $("#zoom").addEventListener("input", (e) => ($("#photo-inner").style.width = e.target.value + "%"));
  $("#overlay").addEventListener("click", (e) => {
    const id = e.target.dataset?.id;
    if (id == null) return;
    const r = page().rows.find((x) => String(x.id) === id);
    if (!r.keep && !$("#show-hidden").checked) { $("#show-hidden").checked = true; renderRows(); }
    select(r.id, false);
    $(`.row[data-id="${id}"] input.text`)?.focus();
    $(`.row[data-id="${id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  });

  const list = $("#row-list");
  list.addEventListener("focusin", (e) => { const r = rowOf(e.target); if (r) select(r.id, true); });
  list.addEventListener("input", (e) => {
    const r = rowOf(e.target);
    if (!r) return;
    if (e.target.matches("input.text")) { r.text = e.target.value; scheduleSave(); }
  });
  list.addEventListener("change", (e) => {
    const r = rowOf(e.target);
    if (!r) return;
    if (e.target.matches(".keep")) r.keep = e.target.checked;
    else if (e.target.matches(".kind")) { r.kind = e.target.value; r.keep = r.kind === "text" || r.kind === "title"; }
    else return;
    scheduleSave();
    renderRows(r.id);
    renderPhoto();
  });
  list.addEventListener("click", (e) => {
    const r = rowOf(e.target);
    if (!r) return;
    if (e.target.matches(".br")) { r.br = !r.br; scheduleSave(); renderRows(r.id); }
    else if (e.target.matches(".undo")) { r.text = r.ocr; scheduleSave(); renderRows(r.id); }
    else if (e.target.matches(".del")) { page().rows = page().rows.filter((x) => x !== r); scheduleSave(); renderRows(); }
  });
  list.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !e.target.matches("input.text")) return;
    e.preventDefault();
    const inputs = [...list.querySelectorAll(".row:not(.hide) input.text")];
    const i = inputs.indexOf(e.target);
    (inputs[i + (e.shiftKey ? -1 : 1)] || e.target).focus();
  });

  $("#btn-add").addEventListener("click", () => {
    const p = page();
    const id = Math.max(-1, ...p.rows.map((r) => +r.id)) + 1;
    const at = sel != null ? p.rows.findIndex((r) => r.id === sel) + 1 : p.rows.length;
    p.rows.splice(at, 0, { id, kind: "text", keep: true, br: false, text: "", ocr: "", score: 1, boxes: [] });
    scheduleSave();
    renderRows(id);
  });

  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.key === "ArrowRight") { e.preventDefault(); go(cur + 1); }
    if (e.ctrlKey && e.key === "ArrowLeft") { e.preventDefault(); go(cur - 1); }
  });

  $("#title").addEventListener("change", (e) => api("POST", "/api/title", { title: e.target.value }));

  $("#btn-pack").addEventListener("click", async (e) => {
    const unreviewed = S.pages.filter((p) => !p.reviewed).map((p) => p.n);
    e.target.disabled = true;
    message("학습팩을 만드는 중…");
    try {
      await flush();
      const r = await api("POST", "/api/pack");
      message(`학습팩을 만들었습니다: ${r.pages}쪽 · ${r.sentences}문장 → ${r.dir}` +
        `  ·  viewer 폴더를 USB로 복사해 사무실에서 여세요.` +
        (unreviewed.length ? `  (아직 검수하지 않은 쪽: ${unreviewed.join(", ")})` : ""));
    } catch (err) {
      message("학습팩 만들기 실패: " + err.message, true);
    } finally {
      e.target.disabled = false;
    }
  });
  $("#btn-quit").addEventListener("click", async () => {
    await flush();
    await api("POST", "/api/quit");
    document.body.innerHTML = `<p style="padding:40px;font-size:18px">검수 화면을 닫았습니다. 이 탭을 닫아도 됩니다.</p>`;
  });
  window.addEventListener("beforeunload", () => { if (dirty) flush(); });
}

(async function start() {
  S = await api("GET", "/api/state");
  document.title = `OCR 검수 — ${S.meta.title}`;
  $("#title").value = S.meta.title;
  $("#lang").textContent = S.langName;
  bind();
  go(1);
})();
