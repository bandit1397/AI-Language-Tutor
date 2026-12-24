// 화면: 읽기 / 단어 정보 / 단어장 / 복습
"use strict";
(function (LT) {
  const $ = (s) => document.querySelector(s);
  const esc = LT.esc;
  const LANG_ATTR = { ja: "ja", zh: "zh-CN" };

  const SAMPLES = {
    ja: "日本語を勉強することは楽しいです。毎朝、電車の中で新聞を読みながら、知らない言葉を調べています。先生に教えてもらった文法は、もう忘れてしまいました。",
    zh: "我们一起去北京大学学习汉语。虽然汉语的声调很难，但是我越来越喜欢说中文了。你把这本书看完了吗？",
  };

  const settings = Object.assign(
    { lang: "ja", view: "read", reading: true, practice: false, tone: true, structure: true, ko: true, size: 24, rate: 0.9, packId: null, origOpen: true },
    LT.store.get("settings", {})
  );
  const saveSettings = () => LT.store.set("settings", settings);
  const state = { analyses: [], sel: null, pack: null, noteMap: [], orphans: [] };
  const packIndex = () => window.__LT_PACK_INDEX || [];

  const engine = () => (settings.lang === "ja" ? LT.ja : LT.zh);

  // ---------------------------------------------------------------- 로딩 표시
  function busy(msg) {
    $("#loading").hidden = !msg;
    if (msg) $("#loading-msg").textContent = msg;
  }
  const nextFrame = () => new Promise((r) => setTimeout(r, 30));

  // ---------------------------------------------------------------- 언어·탭 전환
  function applySettings() {
    document.querySelectorAll("#lang-switch button").forEach((b) => b.classList.toggle("on", b.dataset.lang === settings.lang));
    document.querySelectorAll("#view-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.view === settings.view));
    document.querySelectorAll(".view").forEach((v) => (v.hidden = v.id !== "view-" + settings.view));
    const root = $("#view-read");
    root.classList.toggle("no-reading", !settings.reading);
    root.classList.toggle("practice", settings.practice);
    root.classList.toggle("tone-on", settings.tone);
    root.classList.toggle("no-structure", !settings.structure);
    root.classList.toggle("ko-hidden", !settings.ko);
    document.documentElement.style.setProperty("--fs", settings.size + "px");
    $("#opt-reading").checked = settings.reading;
    $("#opt-practice").checked = settings.practice;
    $("#opt-tone").checked = settings.tone;
    $("#opt-structure").checked = settings.structure;
    $("#opt-ko").checked = settings.ko;
    $("#opt-size").value = settings.size;
    $("#opt-rate").value = settings.rate;
    $("#rate-out").textContent = settings.rate.toFixed(1) + "배";
    $("#lbl-reading").textContent = settings.lang === "ja" ? "후리가나" : "병음";
    $("#wrap-tone").hidden = settings.lang !== "zh";
    $("#wrap-structure").hidden = settings.lang !== "ja";
    $("#input").setAttribute("lang", LANG_ATTR[settings.lang]);
    $("#pack-bar").hidden = !state.pack;
    $("#btn-photos").hidden = !(state.pack && state.pack.pages.length);
    $("#input-panel").hidden = !!state.pack;
    updateVoice();
    updateCounts();
  }

  async function switchLang(lang) {
    if (settings.lang === lang) return;
    if (state.pack) closePack(false);
    LT.store.set("text." + settings.lang, $("#input").value);
    settings.lang = lang;
    saveSettings();
    $("#input").value = LT.store.get("text." + lang, "");
    state.analyses = [];
    state.sel = null;
    renderSentences();
    renderDetail();
    applySettings();
    if (settings.view === "vocab") renderVocab();
    if (settings.view === "quiz") renderQuiz();
    if (settings.view === "notes") renderNotes();
    if ($("#input").value.trim()) analyzeInput();
  }

  // ---------------------------------------------------------------- 음성
  const packAudio = () => !!(state.pack && state.analyses.some((a) => a.audio));
  function updateVoice() {
    const el = $("#voice-status");
    const v = LT.speech.voiceFor(settings.lang);
    const name = settings.lang === "ja" ? "일본어" : "중국어";
    if (packAudio()) {
      el.className = "voice ok";
      el.textContent = `음성: 학습팩 MP3 — ${state.pack.audio_credit || ""}`;
    } else if (v) {
      el.className = "voice ok";
      el.textContent = `음성: ${v.name}${v.localService ? "" : " (인터넷 음성)"}`;
    } else {
      el.className = "voice no";
      el.textContent = `이 PC에 ${name} 음성이 없어 듣기를 쓸 수 없습니다 (음성 MP3가 들어 있는 학습팩은 들을 수 있습니다)`;
    }
    document.querySelectorAll(".btn-play").forEach((b) => (b.disabled = !v && !state.analyses[+b.dataset.s]?.audio));
    $("#btn-play-all").hidden = !packAudio() && !v;
  }
  LT.speech.listeners.push(updateVoice);

  // 학습팩 MP3 재생 (사무실 PC처럼 음성이 없는 곳에서도 들린다)
  const player = new Audio();
  let playerEnd = null;
  player.addEventListener("ended", () => { const f = playerEnd; playerEnd = null; f && f(); });
  player.addEventListener("error", () => { const f = playerEnd; playerEnd = null; f && f(); });
  function stopAll() {
    playerEnd = null;
    player.pause();
    LT.speech.stop();
  }
  function speakSentence(si, onend) {
    const a = state.analyses[si];
    if (a && a.audio && state.pack) {
      stopAll();
      player.src = `packs/${state.pack.id}/${a.audio}`;
      player.playbackRate = settings.rate;
      playerEnd = onend || null;
      player.play().catch(() => { playerEnd = null; onend && onend(); });
      return;
    }
    speak(a.text, onend);
  }

  // 전체 듣기: 고른 문장(없으면 처음)부터 차례로, 문장마다 반복 횟수만큼
  const playAll = { on: false };
  function startPlayAll(from) {
    if (playAll.on) return stopPlayAll();
    playAll.on = true;
    $("#btn-play-all").textContent = "■ 멈추기";
    const reps = +$("#opt-repeat").value || 1;
    let si = typeof from === "number" ? from : state.sel ? state.sel.s : 0, k = 0;
    const step = () => {
      if (!playAll.on || si >= state.analyses.length) return stopPlayAll();
      const art = document.querySelector(`.sent[data-s="${si}"]`);
      document.querySelectorAll(".sent.playing, .os.playing").forEach((x) => x.classList.remove("playing"));
      art?.classList.add("playing");
      document.querySelectorAll(`.os[data-s="${si}"]`).forEach((x) => x.classList.add("playing"));
      if (k === 0) art?.scrollIntoView({ block: "center", behavior: "smooth" });
      speakSentence(si, () => {
        art?.classList.remove("playing");
        if (++k >= reps) { k = 0; si++; }
        setTimeout(step, k > 0 ? 1200 : 600); // 반복 사이에는 따라 말할 틈
      });
    };
    step();
  }
  function stopPlayAll() {
    playAll.on = false;
    stopAll();
    $("#btn-play-all").textContent = "▶ 전체 듣기";
    document.querySelectorAll(".sent.playing, .os.playing").forEach((x) => x.classList.remove("playing"));
  }

  function speak(text, onend) {
    return LT.speech.speak(text, settings.lang, settings.rate, (ev) => {
      // 인터넷 음성(Google)은 오프라인에서 실패한다
      if (ev && ev.type === "error" && ev.error !== "interrupted" && ev.error !== "canceled") {
        const el = $("#voice-status");
        el.className = "voice no";
        el.textContent = "음성 재생 실패 — 인터넷 음성은 오프라인에서 쓸 수 없습니다";
      }
      onend && onend();
    });
  }

  // ---------------------------------------------------------------- 분석
  async function analyzeInput() {
    const text = $("#input").value.trim();
    LT.store.set("text." + settings.lang, $("#input").value);
    if (!text) { state.analyses = []; renderSentences(); return; }
    try {
      busy("사전 준비 중…");
      await nextFrame();
      await engine().load((m) => busy(m));
      busy("문장 분석 중…");
      await nextFrame();
      state.analyses = LT.splitSentences(text).map((s) => withPatterns(engine().analyze(s)));
      state.sel = null;
      renderSentences();
      renderDetail();
    } catch (e) {
      console.error(e);
      $("#sentences").innerHTML = `<p class="error">오류: ${esc(e.message || e)}</p>`;
    } finally {
      busy(null);
    }
  }

  // ---------------------------------------------------------------- 학습팩
  // 사무실 PC: 파일은 지우지 않고 이 PC 목록에서만 숨긴다
  const hiddenPacks = () => LT.store.get("hiddenPacks", []);
  let showHidden = false;
  function renderLibrary(msg) {
    const all = packIndex();
    const home = LT.notes.home.on;
    const hid = new Set(hiddenPacks());
    const list = all.filter((p) => showHidden || !hid.has(p.id));
    const nHidden = all.filter((p) => hid.has(p.id)).length;
    const cards = list.slice().sort((a, b) => (b.built || "").localeCompare(a.built || "")).map((p) => `
          <div class="pack-card${hid.has(p.id) ? " is-hidden" : ""}" data-pack="${esc(p.id)}" role="button" tabindex="0">
            <span class="lang-tag">${p.lang === "ja" ? "日本語" : "中文"}</span>
            <div class="t">${esc(p.title)}</div>
            <div class="m">${p.kind === "text" ? "원문" : p.pages + "쪽"} · ${p.sentences}문장 · ${esc((p.built || "").slice(0, 10))}</div>
            <div class="pc-tools">
              ${hid.has(p.id) ? `<button class="pc-unhide">다시 보이기</button>`
                : home ? `<button class="pc-del" title="이 학습팩을 packs 폴더에서 지웁니다">🗑 삭제</button>`
                : `<button class="pc-hide" title="파일은 그대로 두고 이 PC 목록에서만 숨깁니다">숨기기</button>`}
              <span class="pc-confirm" hidden>정말 지울까요? <button class="primary pc-del-yes">지우기</button> <button class="pc-del-no">취소</button></span>
            </div>
          </div>`).join("");
    $("#library").innerHTML = (msg ? `<p class="lib-msg">${esc(msg)}</p>` : "") + (all.length
      ? cards + (nHidden ? `<p class="hint lib-hidden">숨긴 학습팩 ${nHidden}개 · <button class="link pc-show-hidden">${showHidden ? "숨긴 것 감추기" : "보이기"}</button></p>` : "")
      : `<p class="empty">학습팩이 없습니다. 집 PC에서 make-pack.bat 으로 만든 뒤 viewer 폴더를 통째로 복사해 오세요.</p>`);
  }
  async function libraryClick(e) {
    const card = e.target.closest("[data-pack]");
    if (e.target.closest(".pc-show-hidden")) { showHidden = !showHidden; return renderLibrary(); }
    if (!card) return;
    const id = card.dataset.pack;
    if (e.target.closest(".pc-del")) { card.querySelector(".pc-confirm").hidden = false; e.target.closest(".pc-del").hidden = true; return; }
    if (e.target.closest(".pc-del-no")) return renderLibrary();
    if (e.target.closest(".pc-del-yes")) {
      const r = await LT.notes.removePack(id);
      if (r.ok && state.pack && state.pack.id === id) closePack(false);
      if (r.ok && settings.packId === id) { settings.packId = null; saveSettings(); }
      return renderLibrary(r.msg);
    }
    if (e.target.closest(".pc-hide")) {
      LT.store.set("hiddenPacks", [...new Set([...hiddenPacks(), id])]);
      return renderLibrary("이 PC 목록에서 숨겼습니다. (파일은 그대로이고, 아래 ‘보이기’로 되돌릴 수 있습니다)");
    }
    if (e.target.closest(".pc-unhide")) {
      LT.store.set("hiddenPacks", hiddenPacks().filter((x) => x !== id));
      return renderLibrary();
    }
    if (e.target.closest(".pc-tools")) return;
    openPack(id);
  }

  async function openPack(id) {
    try {
      busy("학습팩 여는 중…");
      await LT.loadScript(`packs/${id}/pack.js`);
      const pack = window.__LT_PACK?.[id];
      if (!pack) throw new Error("학습팩 파일이 손상되었습니다: " + id);
      if (settings.lang !== pack.lang) {
        LT.store.set("text." + settings.lang, $("#input").value);
        settings.lang = pack.lang;
      }
      state.pack = pack;
      settings.packId = id;
      settings.view = "read";
      saveSettings();
      $("#pack-title").textContent = pack.title;
      $("#pack-info").textContent = `${pack.kind === "text" ? "붙여 넣은 원문" : pack.pages.length + "쪽"} · ${pack.sentences.length}문장`;
      applySettings();
      await engine().load((m) => busy(m));
      busy("문장 분석 중…");
      await nextFrame();
      state.analyses = pack.sentences.map((s) => {
        const a = Object.assign(withPatterns(engine().analyze(s.text, s.yomi)), { page: s.page, para: s.para, kind: s.kind, sid: s.id, ko: s.ko || "", audio: s.audio || "", grammar: s.grammar || [], ocr: s.ocr || [], ai: s.ai || "" });
        if (s.kind === "title") a.chunks = null; // 제목에는 문장 성분 표시를 하지 않음
        return a;
      });
      state.sel = null;
      refreshNotes();
      renderSentences();
      renderDetail();
    } catch (e) {
      console.error(e);
      settings.packId = null;
      saveSettings();
      state.pack = null;
      applySettings();
      $("#sentences").innerHTML = `<p class="error">학습팩을 열 수 없습니다: ${esc(e.message || e)}</p>`;
    } finally {
      busy(null);
    }
  }

  function closePack(reanalyze = true) {
    state.pack = null;
    state.noteMap = [];
    settings.packId = null;
    saveSettings();
    state.analyses = [];
    state.sel = null;
    applySettings();
    renderSentences();
    renderDetail();
    if (reanalyze && $("#input").value.trim()) analyzeInput();
  }

  function togglePhoto(n, force) {
    const fig = $(`#photo-${n}`);
    if (!fig) return;
    const img = fig.querySelector("img");
    if (!img.getAttribute("src")) img.src = img.dataset.src;
    fig.hidden = force != null ? !force : !fig.hidden;
  }

  // ---------------------------------------------------------------- 본문 렌더링
  function rubyHTML(ruby) {
    return ruby.map((r) => {
      const tc = r.tone != null ? ` class="t${r.tone % 5}"` : "";
      return r.r ? `<ruby${tc}>${esc(r.t)}<rt>${esc(r.r)}</rt></ruby>` : `<span${tc}>${esc(r.t)}</span>`;
    }).join("");
  }
  function tokHTML(t, si, ti) {
    const cls = "tok" + (t.clickable ? "" : " plain");
    const attrs = t.clickable ? ` data-s="${si}" data-t="${ti}" tabindex="0"` : "";
    return `<span class="${cls}"${attrs}>${rubyHTML(t.ruby)}</span>`;
  }

  // 문형 사전(patterns.js) 결과를 분석에 붙이고, 직접 고친 읽기를 적용한다
  function withPatterns(a) {
    a.patterns = LT.patterns ? LT.patterns.find(settings.lang, a.text) : [];
    if (settings.lang === "ja") applyYomiFix(a);
    return a;
  }

  // ---------------------------------------------------------------- 읽기 직접 고치기 (이 PC 에 저장)
  const yomiFix = () => LT.store.get("yomiFix", {});
  const fixKey = (a, ti) => `${a.text}\u0000${ti}`;
  function applyYomiFix(a) {
    const fx = yomiFix();
    a.tokens.forEach((t, ti) => {
      const r = fx[fixKey(a, ti)] || fx["*\u0000" + t.surface];
      if (r && r !== t.reading) { t.reading = r; t.ruby = LT.ja.furigana(t.surface, r); t.fixed = true; }
    });
  }
  function saveYomiFix(a, ti, reading, everywhere) {
    const fx = yomiFix();
    const t = a.tokens[ti];
    delete fx[fixKey(a, ti)];
    delete fx["*\u0000" + t.surface];
    if (reading) fx[everywhere ? "*\u0000" + t.surface : fixKey(a, ti)] = reading;
    LT.store.set("yomiFix", fx);
    // 화면에 있는 모든 문장 다시 적용
    for (const x of state.analyses) {
      x.tokens.forEach((tk, k) => {
        if (tk.surface !== t.surface) return;
        const r = fx[fixKey(x, k)] || fx["*\u0000" + tk.surface];
        if (r) { tk.reading = r; tk.ruby = LT.ja.furigana(tk.surface, r); tk.fixed = true; }
      });
    }
    if (!reading) { // 되돌리기: 고친 기록이 없는 같은 단어는 원래 분석으로
      for (const x of state.analyses) {
        if (!x.tokens.some((tk) => tk.surface === t.surface && tk.fixed)) continue;
        const s = state.pack && state.pack.sentences.find((y) => y.text === x.text);
        const fresh = engine().analyze(x.text, s && s.yomi).tokens;
        x.tokens.forEach((tk, k) => {
          if (tk.surface === t.surface && !(fx[fixKey(x, k)] || fx["*\u0000" + tk.surface]) && fresh[k]) x.tokens[k] = fresh[k];
        });
      }
    }
    renderSentences();
    document.querySelector(`.tok[data-s="${state.sel.s}"][data-t="${state.sel.t}"]`)?.classList.add("sel");
    renderDetail();
  }

  // ---------------------------------------------------------------- 학습자 수정란 (문장마다)
  function refreshNotes() {
    if (!state.pack) { state.noteMap = []; state.orphans = []; return; }
    const r = LT.notes.forPack(state.pack);
    state.noteMap = r.map;
    state.orphans = r.orphans;
  }
  const myKind = () => (LT.notes.home.on ? "home" : "local");
  function noteButton(si) {
    const n = state.noteMap[si] || {};
    const has = n.home || n.local;
    return `<button class="btn-note${has ? " has" : ""}" data-s="${si}" title="이 문장에 메모·수정 내용을 적어 둡니다">${has ? "📝 수정란" : "✎ 수정란"}</button>`;
  }
  function learnerHTML(si) {
    const n = state.noteMap[si] || {};
    const homeOn = LT.notes.home.on;
    const mine = n[myKind()];
    const block = (cls, tag, rec) => rec ? `<div class="lnote ${cls}"><span class="ln-tag">${tag}</span><div class="ln-body">${esc(rec.note)}</div></div>` : "";
    return `<div class="learner" data-s="${si}">
      ${block("home", "집 수정", n.home)}
      ${block("local", homeOn ? "이 PC 메모" : "사무실 추가", n.local)}
      <div class="ln-edit" hidden>
        <div class="ln-where">${homeOn
          ? "<b>집 수정</b>으로 저장 → viewer\\packs\\notes.js 파일에 기록되어 packs 폴더를 복사하면 사무실에서도 보입니다."
          : "<b>사무실 추가</b>로 저장 → 이 PC 에만 저장됩니다 (단어장 백업에 포함). 집 PC 라면 「수정본」 탭에서 ‘이 PC는 집 PC’를 켜세요."}</div>
        <textarea class="ln-in" rows="3" placeholder="GPT 발음, 고친 해석, 외울 점 등을 자유롭게 적으세요.">${esc(mine ? mine.note : "")}</textarea>
        <div class="row">
          <button class="primary ln-save">저장</button>
          <button class="ln-cancel">닫기</button>
          ${mine ? `<button class="ln-del">지우기</button>` : ""}
          <span class="ln-msg hint"></span>
        </div>
      </div>
    </div>`;
  }
  function redrawLearner(si, msg) {
    const art = document.querySelector(`.sent[data-s="${si}"]`);
    if (!art) return;
    art.querySelector(".learner").outerHTML = learnerHTML(si);
    art.querySelector(".btn-note").outerHTML = noteButton(si);
    if (msg) {
      const ed = art.querySelector(".ln-edit");
      ed.hidden = false;
      ed.querySelector(".ln-msg").textContent = msg;
    }
  }
  async function saveLearner(si, text) {
    const kind = myKind();
    const s = state.pack.sentences[si];
    const r = await LT.notes.save(kind, state.pack.id, s, text, (state.noteMap[si] || {})[kind]);
    refreshNotes();
    redrawLearner(si, r.msg);
    countNotes();
    const ed = document.querySelector(`.sent[data-s="${si}"] .ln-edit`);
    if (ed && r.ok) setTimeout(() => { if (ed.isConnected) ed.hidden = true; }, 1500);
  }

  // ---------------------------------------------------------------- 원문 상자 (위에 원문 전체, 아래에 한 문장씩)
  function origHTML(from, to, label) {
    const la = LANG_ATTR[settings.lang];
    let html = "", para = null, open = false;
    for (let si = from; si < to; si++) {
      const a = state.analyses[si];
      const text = a.tokens.map((t) => rubyHTML(t.ruby)).join("");
      if (a.kind === "title") {
        if (open) { html += "</p>"; open = false; }
        html += `<p class="orig-title"><span class="os" data-s="${si}">${text}</span></p>`;
        para = null;
        continue;
      }
      if (!open || a.para !== para) { if (open) html += "</p>"; html += "<p>"; open = true; para = a.para; }
      html += `<span class="os" data-s="${si}">${text}</span>`;
    }
    if (open) html += "</p>";
    const hasAudio = state.analyses.slice(from, to).some((a) => a.audio) || !!LT.speech.voiceFor(settings.lang);
    return `<section class="orig${settings.origOpen ? "" : " closed"}">
      <div class="orig-head"><b>원문</b>${label ? ` <span class="hint">${esc(label)}</span>` : ""}
        <span class="hint">문장을 누르면 아래의 그 문장으로 갑니다</span>
        <span class="orig-btns">
          <button class="orig-play" data-s="${from}" ${hasAudio ? "" : "disabled"} title="여기서부터 차례로 듣기">▶ 이어 듣기</button>
          <button class="orig-toggle">${settings.origOpen ? "접기" : "펼치기"}</button>
        </span></div>
      <div class="orig-body" lang="${la}">${html}</div>
    </section>`;
  }
  // 쪽마다(사진 학습팩) 또는 한 번(원문 학습팩·붙여 넣은 본문) 원문 상자를 넣을 위치
  function origRanges() {
    const n = state.analyses.length;
    const pack = state.pack;
    if (!pack || !pack.pages.length) return [[0, n]];
    const out = [];
    let start = 0;
    for (let i = 1; i <= n; i++) if (i === n || state.analyses[i].page !== state.analyses[start].page) { out.push([start, i]); start = i; }
    return out;
  }
  function gotoSent(si) {
    const art = document.querySelector(`.sent[data-s="${si}"]`);
    if (!art) return;
    art.scrollIntoView({ block: "center", behavior: "smooth" });
    art.classList.add("flash");
    setTimeout(() => art.classList.remove("flash"), 1600);
  }

  function renderSentences() {
    const box = $("#sentences");
    if (!state.analyses.length) {
      box.innerHTML = `<p class="empty">위에 본문을 넣고 <b>분석하기</b>를 누르세요.</p>`;
      return;
    }
    const hasVoice = !!LT.speech.voiceFor(settings.lang);
    const pack = state.pack;
    const ranges = new Map(origRanges().map(([f, t]) => [f, t]));
    const byPage = pack && pack.pages.length;
    box.innerHTML = state.analyses.map((a, si) => {
      const prev = state.analyses[si - 1];
      let head = "";
      if (byPage && (!prev || prev.page !== a.page)) {
        const pg = pack.pages.find((p) => p.n === a.page);
        head = `<div class="page-head">${a.page}쪽 ${pg ? `<button data-photo="${a.page}">원본 사진</button>` : ""}</div>
          ${pg ? `<figure class="page-photo" id="photo-${a.page}" hidden><img data-src="packs/${esc(pack.id)}/${esc(pg.img)}" alt="${a.page}쪽 원본"></figure>` : ""}`;
      }
      if (ranges.has(si) && state.analyses.length > 1) {
        head += origHTML(si, ranges.get(si), byPage ? `${a.page}쪽` : "");
        if (!byPage) head += `<div class="page-head">한 문장씩</div>`;
      }
      const cont = pack && prev && prev.para === a.para && !head ? " para-cont" : "";
      const title = a.kind === "title" ? " title-sent" : "";
      let line;
      if (a.chunks) {
        line = a.chunks.map((c) => {
          const inner = a.tokens.slice(c.from, c.to + 1).map((t, k) => tokHTML(t, si, c.from + k)).join("");
          if (!c.role) return `<span class="chunk role-none">${inner}</span>`;
          return `<span class="chunk role-${c.role.key}" title="${esc(c.role.note || "")}">${inner}<span class="role-label">${esc(c.role.label)}</span></span>`;
        }).join("");
      } else {
        line = a.tokens.map((t, ti) => tokHTML(t, si, ti)).join("");
      }
      const la = LANG_ATTR[settings.lang];
      const pats = a.patterns || [];
      const gram = a.grammar || [];
      const nNotes = gram.length + pats.length + a.notes.length;
      const notes = nNotes
        ? `<dl class="notes" hidden>${gram.map((g) => `<dt class="gem-dt"><span class="gem-tag">AI</span> <span lang="${la}">${esc(g.point)}</span></dt><dd>${esc(g.explain)}</dd>`).join("")}${pats.map((p) => `<dt class="pat-dt"><span lang="${la}">${esc(p.p)}</span> <span class="lv">${esc(p.lv)}</span> — ${esc(p.ko)}</dt><dd>${esc(p.ex)} <span class="pat-src" lang="${la}">「${esc(p.text)}」</span></dd>`).join("")}
            ${a.notes.map((n) => `<dt lang="${la}">${esc(n.title)}</dt><dd>${esc(n.body)}</dd>`).join("")}</dl>`
        : "";
      const chips = pats.length
        ? `<div class="pats">${pats.map((p) => `<button class="pat" data-s="${si}" title="${esc(p.ko)} · ${esc(p.ex)}"><span lang="${la}">${esc(p.p)}</span><small>${esc(p.lv)}</small></button>`).join("")}</div>`
        : "";
      const who = a.ai === "gemini" ? "Gemini(구글 AI)" : "집 PC 의 로컬 AI";
      const ko = a.ko ? `<p class="ko-line" title="AI 해석 (${who} 가 만든 번역입니다. 틀릴 수 있어요)"><span class="ko-tag">해석</span>${esc(a.ko)}</p>` : "";
      const ocr = (a.ocr || []).length
        ? `<p class="ocr-warn" title="Gemini 가 사진 글자 인식(OCR) 오류로 의심한 곳입니다. 원본 사진과 비교해 보세요">⚠ 인식 오류 의심: ${a.ocr.map((o) => `<span lang="${la}">${esc(o.wrong)} → <b>${esc(o.right)}</b></span>`).join(", ")}</p>`
        : "";
      return `${head}<article class="sent${cont}${title}" data-s="${si}">
        <div class="sent-head">
          <span class="num">${si + 1}</span>
          <button class="btn-play" data-s="${si}" ${hasVoice || a.audio ? "" : "disabled"} title="문장 듣기">▶ 듣기</button>
          ${nNotes ? `<button class="btn-notes" data-s="${si}">문법 노트 ${nNotes}</button>` : ""}
          ${pack ? noteButton(si) : ""}
        </div>
        <div class="line" lang="${la}">${line}</div>
        ${ko}${ocr}${chips}
        ${notes}
        ${pack ? learnerHTML(si) : ""}
      </article>`;
    }).join("");
    updateVoice();
    LT.practice && LT.practice.reset();
  }

  // ---------------------------------------------------------------- 단어 상세
  function renderDetail() {
    const box = $("#detail");
    const sel = state.sel;
    if (!sel) { box.innerHTML = `<p class="empty">단어를 누르면 읽기·뜻·한자 정보가 여기에 나옵니다.</p>`; return; }
    const a = state.analyses[sel.s];
    const t = a.tokens[sel.t];
    const lang = settings.lang;
    const entries = engine().lookup(t);
    const hasVoice = !!LT.speech.voiceFor(lang);
    let html = `<div class="word" lang="${LANG_ATTR[lang]}">${rubyHTML(t.ruby)}</div>
      <div class="row">
        <button class="btn-play-word" ${hasVoice ? "" : "disabled"} title="${hasVoice ? "" : "단어 발음은 이 PC에 음성이 있어야 합니다. 문장 ▶ 듣기를 쓰세요"}">▶ 발음</button>
        <button class="btn-add" ${inVocab(lang, t.base) ? "disabled" : ""}>${inVocab(lang, t.base) ? "단어장에 있음" : "＋ 단어장"}</button>
      </div>
      <dl class="meta">`;
    if (lang === "ja") {
      const cands = [...new Set(entries.flatMap((e) => e.forms.includes(t.surface) || e.forms.includes(t.base) ? e.readings : []))]
        .filter((r) => r !== t.reading).slice(0, 4);
      html += `<dt>읽기</dt><dd lang="ja">${esc(t.reading || "-")} ${t.fixed ? `<span class="badge">직접 고침</span>` : ""}
          <button class="link btn-fix" title="읽기가 틀렸으면 고칠 수 있습니다 (이 PC 에 저장)">고치기</button>
          <div class="fix-box" hidden>
            <input class="fix-in" lang="ja" value="${esc(t.reading || "")}" placeholder="ひらがな">
            ${cands.map((r) => `<button class="fix-cand" data-r="${esc(r)}" lang="ja">${esc(r)}</button>`).join("")}
            <label><input type="checkbox" class="fix-all"> 모든 문장의 「${esc(t.surface)}」</label>
            <button class="primary fix-save">저장</button> ${t.fixed ? `<button class="fix-reset">원래대로</button>` : ""}
          </div></dd>
        <dt>품사</dt><dd>${esc(t.posKo)}</dd>`;
      if (t.base !== t.surface) html += `<dt>기본형</dt><dd lang="ja">${esc(t.base)}</dd>`;
      if (t.conj) html += `<dt>활용</dt><dd>${esc(t.conj)}</dd>`;
    } else {
      const dictPy = entries[0]?.pinyin;
      html += `<dt>병음</dt><dd>${t.ruby.filter((r) => r.r).map((r) => `<span class="t${r.tone % 5}">${esc(r.r)}</span>`).join(" ")}</dd>`;
      if (dictPy && dictPy.replace(/\s/g, "").toLowerCase() !== t.reading.replace(/\s/g, "").toLowerCase())
        html += `<dt>사전 성조</dt><dd>${esc(dictPy)} <span class="pos">(문장에서는 성조 변화·다음자 때문에 다르게 읽음)</span></dd>`;
    }
    html += `</dl>`;

    const ko = LT.han.koreanWord(t.base) || (t.base !== t.surface ? LT.han.koreanWord(t.surface) : null);
    if (ko) html += `<div class="ko-word">한국 한자어: <b>${esc(ko.reading)}</b> <span lang="zh-CN">(${esc(ko.form)})</span>
      <span class="pos">— 같은 한자어라도 한국어와 뜻이 다를 수 있음</span></div>`;

    html += `<h4>사전 ${lang === "ja" ? "(JMdict · 영어 뜻)" : "(CC-CEDICT · 영어 뜻)"}</h4>`;
    if (!entries.length) html += `<p class="empty">사전에 없는 단어입니다.</p>`;
    for (const e of entries) {
      if (lang === "ja") {
        html += `<div class="entry"><div class="head" lang="ja">${esc(e.forms.join("・") || e.readings[0])}
          ${e.forms.length ? `【${esc(e.readings.join("・"))}】` : ""} ${e.common ? `<span class="badge">상용</span>` : ""}</div>
          <ol>${e.senses.slice(0, 6).map((s) => `<li><span class="pos">${esc(s.pos)}</span> ${esc(s.gloss)}</li>`).join("")}</ol></div>`;
      } else {
        const py = e.pinyin.split(" ").map((p, i) => `<span class="t${e.tones[i] % 5}">${esc(p)}</span>`).join(" ");
        html += `<div class="entry"><div class="head"><span lang="zh-CN">${esc(e.simp)}${e.trad !== e.simp ? ` [${esc(e.trad)}]` : ""}</span> ${py}
          ${e.proper ? `<span class="badge gray">고유명사</span>` : ""}</div>
          <ol>${e.gloss.split("; ").slice(0, 8).map((g) => `<li>${esc(g)}</li>`).join("")}</ol></div>`;
      }
    }

    const chars = [...new Set([...t.base, ...t.surface].filter(LT.isHan))];
    if (chars.length) {
      html += `<h4>한자</h4>`;
      for (const ch of chars) html += kanjiCard(LT.han.info(ch), lang);
    }
    box.innerHTML = html;
    box.querySelector(".btn-play-word")?.addEventListener("click", () => speak(t.surface));
    box.querySelector(".btn-add")?.addEventListener("click", () => addVocab(t, a.text, entries, a));
    box.querySelector(".btn-fix")?.addEventListener("click", () => { const f = box.querySelector(".fix-box"); f.hidden = !f.hidden; f.querySelector("input").focus(); });
    box.querySelectorAll(".fix-cand").forEach((b) => b.addEventListener("click", () => { box.querySelector(".fix-in").value = b.dataset.r; }));
    const save = () => {
      const r = LT.kataToHira(box.querySelector(".fix-in").value.trim());
      if (r && /^[\u3041-\u309fー]+$/.test(r)) saveYomiFix(a, sel.t, r, box.querySelector(".fix-all").checked);
    };
    box.querySelector(".fix-save")?.addEventListener("click", save);
    box.querySelector(".fix-in")?.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) save(); });
    box.querySelector(".fix-reset")?.addEventListener("click", () => saveYomiFix(a, sel.t, "", false));
  }

  function kanjiCard(k, lang) {
    const rows = [];
    if (k.koHun.length) rows.push(`<div class="ko">${esc(k.koHun.join(" / "))}${k.koForm ? ` <span class="pos">(${esc(k.koForm)})</span>` : ""}</div>`);
    if (lang === "ja") {
      if (k.on.length) rows.push(`<div><span class="lbl">음독</span> <span lang="ja">${esc(k.on.join("、"))}</span></div>`);
      if (k.kun.length) rows.push(`<div><span class="lbl">훈독</span> <span lang="ja">${esc(k.kun.join("、"))}</span></div>`);
      if (k.jaMean.length) rows.push(`<div><span class="lbl">뜻</span> ${esc(k.jaMean.join(", "))}</div>`);
    } else {
      if (k.mandarin) rows.push(`<div><span class="lbl">병음</span> ${esc(k.mandarin)}</div>`);
      if (k.trad || k.simp) rows.push(`<div><span class="lbl">${k.trad ? "번체" : "간체"}</span> <span lang="zh-CN">${esc(k.trad || k.simp)}</span></div>`);
      if (k.enDef) rows.push(`<div><span class="lbl">뜻</span> ${esc(k.enDef)}</div>`);
    }
    const facts = [];
    if (k.strokes) facts.push(`${k.strokes}획`);
    if (k.radical) facts.push(`부수 ${k.radical}`);
    if (lang === "ja") {
      if (k.grade) facts.push(k.grade <= 6 ? `교육한자 ${k.grade}학년` : k.grade === 8 ? "상용한자" : "인명용");
      if (k.jlptOld) facts.push(`구JLPT ${k.jlptOld}급`);
      if (k.freq) facts.push(`빈도 ${k.freq}위`);
    }
    if (facts.length) rows.push(`<div class="pos">${esc(facts.join(" · "))}</div>`);
    return `<div class="kanji"><div class="big" lang="${LANG_ATTR[lang]}">${esc(k.ch)}</div><div>${rows.join("")}</div></div>`;
  }

  // ---------------------------------------------------------------- 단어장 (간단한 간격 반복; 5단계에서 FSRS 로 교체)
  const vocab = () => LT.store.get("vocab", []);
  const saveVocab = (v) => { LT.store.set("vocab", v); updateCounts(); };
  const inVocab = (lang, word) => vocab().some((v) => v.lang === lang && v.word === word);

  function addVocab(t, sentence, entries, a) {
    const v = vocab();
    if (v.some((x) => x.lang === settings.lang && x.word === t.base)) return;
    let reading, meaning;
    if (settings.lang === "ja") {
      reading = t.base === t.surface ? t.reading : (entries[0]?.readings[0] || t.reading);
      meaning = entries[0]?.senses.slice(0, 3).map((s) => s.gloss).join(" / ") || "";
    } else {
      reading = entries[0]?.pinyin || t.reading; // 단어장에는 성조 변화 전 사전 성조를 저장
      meaning = entries[0]?.gloss.split("; ").slice(0, 4).join("; ") || "";
    }
    const ko = LT.han.koreanWord(t.base);
    if (ko) meaning = `[${ko.reading}] ` + meaning;
    v.push({ id: Date.now() + Math.random().toString(36).slice(2, 6), lang: settings.lang, word: t.base, reading, meaning, sentence, box: 0, due: Date.now(), added: Date.now(),
      ko: (a && a.ko) || "", audio: a && a.audio && state.pack ? `packs/${state.pack.id}/${a.audio}` : "" });
    saveVocab(v);
    renderDetail();
  }

  function updateCounts() {
    const v = vocab().filter((x) => x.lang === settings.lang);
    $("#vocab-count").textContent = v.length ? `(${v.length})` : "";
    const due = v.filter((x) => x.due <= Date.now()).length;
    $("#due-count").textContent = due ? String(due) : "";
  }

  function renderVocab() {
    const list = vocab().filter((x) => x.lang === settings.lang).sort((a, b) => b.added - a.added);
    const la = LANG_ATTR[settings.lang];
    $("#vocab-body").innerHTML = list.length
      ? list.map((x) => `<tr>
          <td class="w" lang="${la}">${esc(x.word)}</td><td lang="${la}">${esc(x.reading)}</td><td>${esc(x.meaning)}</td>
          <td class="s" lang="${la}">${esc(x.sentence)}</td><td>${x.due <= Date.now() ? "오늘" : LT.srs.label(x.due - Date.now()) + " 후"}</td>
          <td><button data-del="${esc(x.id)}">삭제</button></td></tr>`).join("")
      : `<tr><td colspan="6" class="empty">아직 단어가 없습니다. 읽기 화면에서 단어를 누르고 ＋ 단어장을 누르세요.</td></tr>`;
  }

  function exportVocab() {
    const data = { app: "offline-language-tutor", version: 1, exported: new Date().toISOString(), vocab: vocab(), yomiFix: yomiFix(),
      notesLocal: LT.store.get("notesLocal", {}), notesHome: LT.store.get("notesHome", {}) };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
    a.download = `단어장백업_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function importVocab(file) {
    const r = new FileReader();
    r.onload = () => {
      try {
        const data = JSON.parse(r.result);
        const incoming = Array.isArray(data) ? data : data.vocab;
        if (!Array.isArray(incoming)) throw new Error("단어장 백업 파일이 아닙니다.");
        const cur = vocab();
        const keys = new Set(cur.map((x) => x.lang + "\u0000" + x.word));
        let added = 0;
        for (const x of incoming) if (x && x.word && x.lang && !keys.has(x.lang + "\u0000" + x.word)) { cur.push(x); added++; }
        saveVocab(cur);
        if (data.yomiFix && typeof data.yomiFix === "object") LT.store.set("yomiFix", Object.assign(yomiFix(), data.yomiFix));
        for (const k of ["notesLocal", "notesHome"]) { // 수정란: 문장마다 더 최근 것을 남긴다
          if (!data[k] || typeof data[k] !== "object") continue;
          const cur = LT.store.get(k, {});
          for (const [pid, m] of Object.entries(data[k])) for (const [t, r] of Object.entries(m || {}))
            if (r && (!cur[pid] || !cur[pid][t] || (r.t || 0) > (cur[pid][t].t || 0))) (cur[pid] ||= {})[t] = r;
          LT.store.set(k, cur);
        }
        if (state.pack) { refreshNotes(); renderSentences(); }
        renderVocab();
        alertInline(`${added}개 단어를 불러왔습니다.`);
      } catch (e) { alertInline("불러오기 실패: " + e.message); }
    };
    r.readAsText(file, "utf-8");
  }
  function alertInline(msg) {
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = msg;
    $("#view-vocab .row").appendChild(p);
    setTimeout(() => p.remove(), 4000);
  }

  // ---------------------------------------------------------------- 수정본 탭
  function countNotes() {
    let n = 0;
    const home = LT.notes.all("home"), local = LT.notes.all("local");
    const keys = new Set();
    for (const o of [home, local]) for (const [pid, m] of Object.entries(o)) for (const r of Object.values(m)) keys.add(pid + "\u0000" + r.text);
    n = keys.size;
    $("#notes-count").textContent = n ? `(${n})` : "";
  }
  function notesStatus(msg) {
    const homeOn = LT.notes.home.on;
    $("#opt-homepc").checked = homeOn;
    $("#home-tools").hidden = !homeOn;
    $("#office-hint").hidden = homeOn;
    if (msg != null) { $("#notes-status").textContent = msg; return; }
    const p = LT.notes.pending();
    $("#notes-status").textContent = !LT.notes.canWrite()
      ? "이 브라우저는 파일에 직접 저장할 수 없습니다 → notes.js 내려받기 후 viewer\\packs 에 넣으세요."
      : p ? `아직 파일에 저장하지 않은 수정 ${p}개 → 「지금 파일에 저장」` : "모든 집 수정이 notes.js 에 저장되어 있습니다.";
  }
  async function renderNotes() {
    notesStatus();
    countNotes();
    const box = $("#notes-list");
    const home = LT.notes.all("home"), local = LT.notes.all("local");
    const idx = packIndex();
    const pids = [...new Set([...Object.keys(home), ...Object.keys(local)])]
      .filter((pid) => { const m = idx.find((p) => p.id === pid); return !m || m.lang === settings.lang; })
      .sort((a, b) => ((idx.find((p) => p.id === b) || {}).built || "").localeCompare((idx.find((p) => p.id === a) || {}).built || ""));
    if (!pids.length) {
      box.innerHTML = `<p class="empty">아직 수정란에 적은 문장이 없습니다. 학습팩을 열고 문장의 <b>✎ 수정란</b>을 누르세요.</p>`;
      return;
    }
    const la = LANG_ATTR[settings.lang];
    const block = (cls, tag, rec) => rec ? `<div class="lnote ${cls}"><span class="ln-tag">${tag}</span><div class="ln-body">${esc(rec.note)}</div></div>` : "";
    const localTag = LT.notes.home.on ? "이 PC 메모" : "사무실 추가";
    let html = "";
    for (const pid of pids) {
      const meta = idx.find((p) => p.id === pid);
      let pack = null;
      if (meta) { try { await LT.loadScript(`packs/${pid}/pack.js`); pack = window.__LT_PACK?.[pid] || null; } catch { pack = null; } }
      html += `<h3 class="notes-pack">${esc(meta ? meta.title : "(지워진 학습팩) " + pid)}</h3>`;
      if (pack) {
        const { map, orphans } = LT.notes.forPack(pack);
        map.forEach((n, i) => {
          if (!n.home && !n.local) return;
          const s = pack.sentences[i];
          html += `<article class="note-card">
            <div class="sent-head"><span class="num">${i + 1}</span><span>${s.page}쪽</span>
              ${s.audio ? `<button class="nc-play" data-pack="${esc(pid)}" data-audio="${esc(s.audio)}">▶ 듣기</button>` : ""}
              <button class="nc-go" data-pack="${esc(pid)}" data-i="${i}">읽기에서 보기 · 고치기</button></div>
            <div class="nc-text" lang="${la}">${esc(s.text)}</div>
            ${s.ko ? `<p class="ko-line"><span class="ko-tag">해석</span>${esc(s.ko)}</p>` : ""}
            ${block("home", "집 수정", n.home)}${block("local", localTag, n.local)}
          </article>`;
        });
        for (const o of orphans) html += orphanCard(o, la, block, localTag);
      } else {
        for (const kind of ["home", "local"]) for (const r of Object.values((kind === "home" ? home : local)[pid] || {}))
          html += orphanCard(Object.assign({ kind }, r), la, block, localTag);
      }
    }
    box.innerHTML = html;
  }
  function orphanCard(o, la, block, localTag) {
    return `<article class="note-card orphan">
      <div class="sent-head"><span class="badge gray">문장을 찾지 못함</span><span class="hint">학습팩을 다시 만들며 문장이 바뀌었거나 지워졌습니다. 적은 내용은 그대로 남아 있습니다.</span></div>
      <div class="nc-text" lang="${la}">${esc(o.text)}</div>
      ${o.kind === "home" ? block("home", "집 수정", o) : block("local", localTag, o)}
    </article>`;
  }
  async function gotoSentence(pid, i) {
    if (!state.pack || state.pack.id !== pid) await openPack(pid);
    settings.view = "read";
    saveSettings();
    applySettings();
    const art = document.querySelector(`.sent[data-s="${i}"]`);
    if (!art) return;
    art.scrollIntoView({ block: "center" });
    art.classList.add("flash");
    setTimeout(() => art.classList.remove("flash"), 1600);
    const ed = art.querySelector(".ln-edit");
    if (ed) ed.hidden = false;
  }

  // ---------------------------------------------------------------- 복습
  let quizCard = null;
  function renderQuiz(revealed = false) {
    const box = $("#quiz");
    const all = vocab().filter((x) => x.lang === settings.lang);
    const due = all.filter((x) => x.due <= Date.now()).sort((a, b) => a.due - b.due);
    if (!all.length) { box.innerHTML = `<div class="card"><p class="empty">단어장이 비어 있습니다.</p></div>`; return; }
    if (!due.length) {
      const next = Math.min(...all.map((x) => x.due));
      box.innerHTML = `<div class="card"><p>오늘 복습할 단어를 모두 마쳤습니다.</p>
        <p class="stat">다음 복습: ${new Date(next).toLocaleString("ko-KR")}</p></div>`;
      return;
    }
    if (!revealed || !quizCard || !due.some((x) => x.id === quizCard.id)) quizCard = due[0];
    const c = quizCard;
    const la = LANG_ATTR[settings.lang];
    const ctx = esc(c.sentence).replace(esc(c.word), `<b>${esc(c.word)}</b>`);
    box.innerHTML = `<div class="card">
      <div class="front" lang="${la}">${esc(c.word)}</div>
      <div class="ctx" lang="${la}">${revealed ? ctx : ""}</div>
      ${revealed
        ? `<div class="back"><div class="rd" lang="${la}">${esc(c.reading)}</div><div class="mn">${esc(c.meaning)}</div></div>
           ${c.ko ? `<p class="pr-ko"><span class="ko-tag">해석</span>${esc(c.ko)}</p>` : ""}
           <div class="row grades">
             ${[[1, "모름"], [2, "어려움"], [3, "알았음"], [4, "쉬움"]].map(([g, name]) =>
               `<button data-grade="${g}" class="${g === 3 ? "primary" : ""}">${name}<small>${LT.srs.label(LT.srs.preview(c, g).due - Date.now())} 후</small></button>`).join("")}
           </div>
           <div class="row">
             ${c.audio ? `<button class="btn-play-ex">▶ 예문 듣기</button>` : ""}
             <button class="btn-play-quiz" ${LT.speech.voiceFor(settings.lang) ? "" : "disabled"}>▶ 발음</button>
           </div>`
        : `<p class="hint">읽기와 뜻을 떠올린 뒤 확인하세요.</p><div class="row"><button class="primary" id="btn-reveal">정답 보기</button></div>`}
      <div class="stat">남은 복습 ${due.length}개${LT.srs.recallNow(c) != null ? ` · 지금 기억하고 있을 확률 약 ${LT.srs.recallNow(c)}%` : " · 새 단어"}</div>
      <p class="hint">단축키: Space = 정답 보기, 1~4 = 평가</p></div>`;
  }
  function gradeQuiz(g) {
    const v = vocab();
    const c = v.find((x) => x.id === quizCard.id);
    if (!c) return;
    LT.srs.grade(c, g); // FSRS: 기억 정도에 맞춰 다음 복습 날짜
    saveVocab(v);
    quizCard = null;
    renderQuiz();
  }

  // ---------------------------------------------------------------- 이벤트
  function selectToken(el) {
    document.querySelectorAll(".tok.sel").forEach((x) => x.classList.remove("sel"));
    el.classList.add("sel");
    if (settings.practice) el.classList.add("revealed");
    state.sel = { s: +el.dataset.s, t: +el.dataset.t };
    renderDetail();
  }

  function bind() {
    $("#lang-switch").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) switchLang(b.dataset.lang); });
    $("#view-tabs").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      settings.view = b.dataset.view;
      saveSettings();
      applySettings();
      if (settings.view === "vocab") renderVocab();
      if (settings.view === "quiz") renderQuiz();
      if (settings.view === "library") renderLibrary();
      if (settings.view === "notes") renderNotes();
      if (settings.view === "practice") LT.practice.render();
    });
    $("#opt-homepc").addEventListener("change", (e) => {
      LT.notes.home.on = e.target.checked;
      notesStatus();
      if (state.pack) { refreshNotes(); renderSentences(); }
      renderNotes();
    });
    $("#btn-notes-folder").addEventListener("click", async () => { notesStatus("저장 중…"); const r = await LT.notes.writeFile(true); notesStatus(r.msg); });
    $("#btn-notes-save").addEventListener("click", async () => { notesStatus("저장 중…"); const r = await LT.notes.writeFile(); notesStatus(r.msg); });
    $("#btn-notes-download").addEventListener("click", () => LT.notes.download());
    $("#notes-list").addEventListener("click", (e) => {
      const go = e.target.closest(".nc-go");
      if (go) return gotoSentence(go.dataset.pack, +go.dataset.i);
      const pl = e.target.closest(".nc-play");
      if (pl) { stopAll(); player.src = `packs/${pl.dataset.pack}/${pl.dataset.audio}`; player.playbackRate = settings.rate; player.play().catch(() => {}); }
    });
    $("#btn-analyze").addEventListener("click", analyzeInput);
    $("#btn-sample").addEventListener("click", () => { $("#input").value = SAMPLES[settings.lang]; analyzeInput(); });
    $("#btn-clear").addEventListener("click", () => { $("#input").value = ""; analyzeInput(); });
    $("#file-open").addEventListener("change", (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => { $("#input").value = r.result; analyzeInput(); };
      r.readAsText(f, "utf-8");
      e.target.value = "";
    });

    const opt = (id, key, fn = (el) => el.checked) => $(id).addEventListener("input", (e) => { settings[key] = fn(e.target); saveSettings(); applySettings(); });
    opt("#opt-reading", "reading");
    opt("#opt-practice", "practice");
    opt("#opt-tone", "tone");
    opt("#opt-structure", "structure");
    opt("#opt-ko", "ko");
    opt("#opt-size", "size", (el) => +el.value);
    opt("#opt-rate", "rate", (el) => +el.value);

    $("#sentences").addEventListener("click", (e) => {
      const tok = e.target.closest(".tok[data-s]");
      if (tok) return selectToken(tok);
      const play = e.target.closest(".btn-play");
      if (play) {
        const art = play.closest(".sent");
        document.querySelectorAll(".sent.playing").forEach((x) => x.classList.remove("playing"));
        art.classList.add("playing");
        speakSentence(+play.dataset.s, () => art.classList.remove("playing"));
        return;
      }
      const os = e.target.closest(".os[data-s]");
      if (os) return gotoSent(+os.dataset.s);
      const op = e.target.closest(".orig-play");
      if (op) { stopPlayAll(); return startPlayAll(+op.dataset.s); }
      if (e.target.closest(".orig-toggle")) {
        settings.origOpen = !settings.origOpen;
        saveSettings();
        document.querySelectorAll(".orig").forEach((o) => {
          o.classList.toggle("closed", !settings.origOpen);
          o.querySelector(".orig-toggle").textContent = settings.origOpen ? "접기" : "펼치기";
        });
        return;
      }
      const nbt = e.target.closest(".btn-note");
      if (nbt) {
        const ed = nbt.closest(".sent").querySelector(".ln-edit");
        ed.hidden = !ed.hidden;
        if (!ed.hidden) ed.querySelector("textarea").focus();
        return;
      }
      const ln = e.target.closest(".learner");
      if (ln) {
        const si = +ln.dataset.s;
        if (e.target.closest(".ln-save")) saveLearner(si, ln.querySelector(".ln-in").value);
        else if (e.target.closest(".ln-del")) saveLearner(si, "");
        else if (e.target.closest(".ln-cancel")) ln.querySelector(".ln-edit").hidden = true;
        return;
      }
      const kl = e.target.closest(".ko-line");
      if (kl) { kl.classList.toggle("reveal"); return; }
      const pc = e.target.closest(".pat");
      if (pc) { const dl = pc.closest(".sent").querySelector(".notes"); dl.hidden = false; return; }
      const nb = e.target.closest(".btn-notes");
      if (nb) { const dl = nb.closest(".sent").querySelector(".notes"); dl.hidden = !dl.hidden; return; }
      const ph = e.target.closest("[data-photo]");
      if (ph) togglePhoto(ph.dataset.photo);
    });
    $("#library").addEventListener("click", libraryClick);
    $("#library").addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches(".pack-card")) { e.preventDefault(); openPack(e.target.dataset.pack); } });
    $("#btn-close-pack").addEventListener("click", () => { stopPlayAll(); closePack(); });
    $("#btn-play-all").addEventListener("click", () => startPlayAll());
    $("#btn-photos").addEventListener("click", (e) => {
      const open = e.target.dataset.open !== "1";
      e.target.dataset.open = open ? "1" : "0";
      e.target.textContent = open ? "원본 사진 모두 접기" : "원본 사진 모두 펼치기";
      (state.pack?.pages || []).forEach((p) => togglePhoto(p.n, open));
    });
    $("#sentences").addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target.matches(".tok[data-s]")) { e.preventDefault(); selectToken(e.target); }
    });

    $("#btn-export").addEventListener("click", exportVocab);
    $("#vocab-import").addEventListener("change", (e) => { if (e.target.files[0]) importVocab(e.target.files[0]); e.target.value = ""; });
    $("#vocab-body").addEventListener("click", (e) => {
      const id = e.target.dataset.del;
      if (!id) return;
      saveVocab(vocab().filter((x) => x.id !== id));
      renderVocab();
    });
    $("#quiz").addEventListener("click", (e) => {
      if (e.target.id === "btn-reveal") return renderQuiz(true);
      const gb = e.target.closest("[data-grade]");
      if (gb) return gradeQuiz(+gb.dataset.grade);
      if (e.target.classList.contains("btn-play-quiz") && quizCard) speak(quizCard.word);
      if (e.target.classList.contains("btn-play-ex") && quizCard) { player.src = quizCard.audio; player.playbackRate = settings.rate; player.play().catch(() => {}); }
    });
    document.addEventListener("keydown", (e) => {
      if (settings.view !== "quiz" || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === " " && $("#btn-reveal")) { e.preventDefault(); renderQuiz(true); }
      else if (/^[1-4]$/.test(e.key) && document.querySelector("#quiz [data-grade]")) gradeQuiz(+e.key);
    });
    LT.practice.bind();
  }

  // 연습 화면(practice.js)이 쓰는 것
  LT.app = { state, settings, LANG_ATTR, speakSentence, rubyHTML };

  // ---------------------------------------------------------------- 시작
  bind();
  if (typeof DecompressionStream === "undefined") {
    $("#sentences").innerHTML = `<p class="error">이 브라우저는 너무 오래되어 사전을 열 수 없습니다. Chrome 80 이상에서 열어 주세요.</p>`;
  }
  $("#input").value = LT.store.get("text." + settings.lang, "");
  if (settings.packId && !packIndex().some((p) => p.id === settings.packId)) settings.packId = null;
  // 학습팩이 있는데 아무것도 열려 있지 않으면 학습팩 목록부터 보여 준다
  if (!settings.packId && packIndex().length && !$("#input").value.trim() && settings.view === "read") settings.view = "library";
  applySettings();
  if (settings.view === "vocab") renderVocab();
  if (settings.view === "quiz") renderQuiz();
  if (settings.view === "library") renderLibrary();
  if (settings.view === "notes") renderNotes();
  countNotes();
  if (settings.view === "practice") settings.view = "read"; // 연습은 문장을 불러온 뒤에
  if (settings.packId) openPack(settings.packId);
  else if ($("#input").value.trim()) analyzeInput();
})(window.LT);
