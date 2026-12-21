// 연습: 받아쓰기 · 빈칸 시험 · 섀도잉(녹음 비교)
// 지금 열려 있는 학습팩(또는 읽기 화면에 넣은 본문)의 문장으로 연습한다.
"use strict";
(function (LT) {
  const $ = (s) => document.querySelector(s);
  const esc = LT.esc;
  const P = { mode: "dictation", i: 0, order: [], score: { ok: 0, n: 0 }, rec: null, recUrl: null, recording: null };

  const app = () => LT.app;
  const sents = () => app().state.analyses.filter((a) => a.kind !== "title" && [...a.text].filter((c) => /[\u3040-\u9fff]/.test(c)).length >= 4);
  const la = () => app().LANG_ATTR[app().settings.lang];
  const ja = () => app().settings.lang === "ja";

  // ---------------------------------------------------------------- 공통
  function render() {
    const box = $("#practice");
    const list = sents();
    document.querySelectorAll("#practice-modes button").forEach((b) => b.classList.toggle("on", b.dataset.mode === P.mode));
    if (!list.length) {
      box.innerHTML = `<div class="card"><p class="empty">먼저 <b>학습팩</b>을 열거나 <b>읽기</b> 화면에 본문을 넣고 분석하세요. 그 문장으로 연습합니다.</p></div>`;
      return;
    }
    if (P.order.length !== list.length) newOrder(list.length);
    if (P.i >= list.length) P.i = 0;
    const a = list[P.order[P.i]];
    const nav = `<div class="pr-nav">
      <button data-pr="prev">◀ 이전</button>
      <span>${P.i + 1} / ${list.length}문장</span>
      <button data-pr="next">다음 ▶</button>
      <label><input type="checkbox" id="pr-shuffle" ${P.shuffle ? "checked" : ""}> 섞기</label>
      <span class="pr-score">${P.score.n ? `맞힌 수 ${P.score.ok} / ${P.score.n}` : ""}</span>
    </div>`;
    box.innerHTML = nav + (P.mode === "dictation" ? dictation(a) : P.mode === "cloze" ? cloze(a) : shadowing(a));
    if (P.mode === "dictation") $("#pr-input")?.focus();
  }
  function newOrder(n) {
    P.order = [...Array(n).keys()];
    if (P.shuffle) for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [P.order[i], P.order[j]] = [P.order[j], P.order[i]]; }
    P.i = 0;
  }
  const current = () => sents()[P.order[P.i]];
  const canPlay = (a) => !!(a.audio || LT.speech.voiceFor(app().settings.lang));
  const playBtn = (a, label = "▶ 듣기") => `<button class="primary" data-pr="play" ${canPlay(a) ? "" : "disabled title='이 문장은 음성이 없습니다'"}>${label}</button>
     <button data-pr="play-slow" ${canPlay(a) ? "" : "disabled"}>▶ 천천히</button>`;
  function play(rate) {
    const a = current();
    const s = app().settings, old = s.rate;
    if (rate) s.rate = rate;
    app().speakSentence(app().state.analyses.indexOf(a), () => {});
    s.rate = old;
  }
  const koHint = (a) => a.ko ? `<p class="pr-ko"><span class="ko-tag">해석</span>${esc(a.ko)}</p>` : "";

  // ---------------------------------------------------------------- 받아쓰기
  function dictation(a) {
    return `<div class="card pr-card">
      <h3>받아쓰기</h3>
      <p class="hint">문장을 듣고 그대로 적으세요. ${ja() ? "한자 대신 히라가나로 적어도 맞게 칩니다." : "한자로 적으세요 (문장부호는 채점하지 않습니다)."} <b>Enter</b> = 채점</p>
      <div class="row">${playBtn(a)}<label><input type="checkbox" id="pr-hint" ${P.hint ? "checked" : ""}> 해석 힌트</label></div>
      ${P.hint ? koHint(a) : ""}
      <textarea id="pr-input" lang="${la()}" rows="2" placeholder="들은 문장을 입력"></textarea>
      <div class="row"><button class="primary" data-pr="check">채점</button><button data-pr="show">정답 보기</button></div>
      <div id="pr-result"></div>
    </div>`;
  }
  const PUNCT = /[\s、。，．,.!?！？「」『』（）()“”"'・·：:；;…—―\-]/g;
  const norm = (s) => s.replace(/[０-９Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(PUNCT, "");
  const hira = (s) => s.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

  // 글자 단위 비교 (LCS) → [{c, t: ok|miss|extra}]
  function diff(ref, got) {
    const A = [...ref], B = [...got], n = A.length, m = B.length;
    const L = Array.from({ length: n + 1 }, () => new Int16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = [];
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && A[i] === B[j]) { out.push({ c: A[i], t: "ok" }); i++; j++; }
      else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) { out.push({ c: B[j], t: "extra" }); j++; }
      else { out.push({ c: A[i], t: "miss" }); i++; }
    }
    return { out, ratio: n ? L[0][0] / Math.max(n, m) : 0 };
  }
  // 일본어는 '한자 그대로'와 '전부 히라가나' 두 정답 중 더 가까운 쪽으로 채점
  function checkDictation() {
    const a = current();
    const got = norm($("#pr-input").value);
    if (!got) return;
    const pairs = [[norm(a.text), got]];
    if (ja()) {
      const hg = hira(got);
      pairs.push([hira(norm(a.tokens.map((t) => t.reading || t.surface).join(""))), hg]); // 전부 히라가나로 쓴 경우
      // 섞어 쓴 경우: 단어마다 입력에 들어 있는 쪽(한자 / 히라가나)을 고른다
      pairs.push([norm(a.tokens.map((t) => (t.reading && hg.includes(hira(t.reading)) && !got.includes(t.surface) ? hira(t.reading) : t.surface)).join("")), got]);
    }
    const best = pairs.map(([r, g]) => diff(r, g)).sort((x, y) => y.ratio - x.ratio)[0];
    const pct = Math.round(best.ratio * 100);
    P.score.n++; if (pct >= 95) P.score.ok++;
    $("#pr-result").innerHTML = `<div class="pr-diff" lang="${la()}">${best.out.map((x) => `<span class="d-${x.t}">${esc(x.c)}</span>`).join("")}</div>
      <p class="pr-pct ${pct >= 95 ? "good" : pct >= 70 ? "mid" : "bad"}">${pct}% 일치 ${pct >= 95 ? "— 잘했어요!" : ""}</p>
      <p class="hint"><span class="d-ok">맞은 글자</span> · <span class="d-miss">빠뜨린 글자</span> · <span class="d-extra">잘못 쓴 글자</span></p>
      <p class="pr-answer" lang="${la()}">${esc(a.text)}</p>${koHint(a)}`;
    $(".pr-score").textContent = `맞힌 수 ${P.score.ok} / ${P.score.n}`;
  }

  // ---------------------------------------------------------------- 빈칸 시험
  const JA_PARTICLES = ["は", "が", "を", "に", "で", "と", "へ", "も", "の", "から", "まで", "より", "や", "ので", "のに", "ば", "て", "ても", "けど", "が"];
  const ZH_FUNC = ["了", "的", "地", "得", "过", "着", "把", "被", "在", "给", "对", "从", "跟", "比", "就", "才", "都", "也", "还", "又", "再"];
  // 문제 만들기: 문형 > 조사/허사 > 내용어 순으로 하나 고른다 (같은 문장이면 같은 문제)
  function makeCloze(a) {
    if (P.cloze && P.cloze.a === a) return P.cloze;
    const toks = a.tokens;
    const cands = [];
    for (const p of a.patterns || []) {
      const piece = p.text.length <= 8 && !/[…]/.test(p.p) ? p.text : null;
      if (piece) cands.push({ kind: "문형", answer: piece, at: p.at, len: piece.length, note: `${p.p} — ${p.ko}. ${p.ex}`, w: 3 });
    }
    let pos = 0;
    toks.forEach((t) => {
      const at = a.text.indexOf(t.surface, pos);
      pos = at >= 0 ? at + t.surface.length : pos;
      if (at < 0) return;
      if (ja() && t.pos === "助詞" && JA_PARTICLES.includes(t.surface)) cands.push({ kind: "조사", answer: t.surface, at, len: t.surface.length, w: 2 });
      else if (!ja() && ZH_FUNC.includes(t.surface)) cands.push({ kind: "허사", answer: t.surface, at, len: t.surface.length, w: 2 });
      else if (t.clickable && [...t.surface].length >= 2 && (ja() ? ["名詞", "動詞", "形容詞", "副詞"].includes(t.pos) : true))
        cands.push({ kind: "단어", answer: t.surface, at, len: t.surface.length, reading: t.reading, w: 1 });
    });
    if (!cands.length) return null;
    // 무게를 두어 무작위로
    const bag = cands.flatMap((c) => Array(c.w).fill(c));
    const q = { ...bag[Math.floor(Math.random() * bag.length)], a };
    q.choices = shuffle([q.answer, ...distractors(q)]).slice(0, 4);
    if (!q.choices.includes(q.answer)) q.choices[0] = q.answer;
    q.choices = shuffle(q.choices);
    P.cloze = q;
    return q;
  }
  function distractors(q) {
    let pool;
    if (q.kind === "조사") pool = JA_PARTICLES;
    else if (q.kind === "허사") pool = ZH_FUNC;
    else if (q.kind === "문형") pool = sents().flatMap((s) => (s.patterns || []).map((p) => p.text).filter((x) => x.length <= 8));
    else pool = sents().flatMap((s) => s.tokens.filter((t) => t.clickable && [...t.surface].length >= 2 && (!ja() || t.pos === q.a.tokens.find((x) => x.surface === q.answer)?.pos)).map((t) => t.surface));
    if (q.kind === "문형" && pool.length < 4) pool = pool.concat(ja() ? ["につれて", "だけでなく", "によると", "わけではない", "ために", "ながら", "ように", "ばかりか"] : ["虽然", "因为", "越来越", "一边", "不但", "如果"]);
    return shuffle([...new Set(pool)].filter((x) => x !== q.answer)).slice(0, 3);
  }
  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function cloze(a) {
    const q = makeCloze(a);
    if (!q) return `<div class="card"><p>이 문장에서는 빈칸을 만들 수 없습니다. 다음 문장으로 가세요.</p></div>`;
    const t = a.text;
    const blanked = esc(t.slice(0, q.at)) + `<span class="blank">${"＿".repeat(Math.min(6, Math.max(2, q.len)))}</span>` + esc(t.slice(q.at + q.len));
    return `<div class="card pr-card">
      <h3>빈칸 시험 <span class="hint">(${q.kind})</span></h3>
      <p class="pr-sentence" lang="${la()}">${blanked}</p>
      ${koHint(a)}
      <div class="pr-choices">${q.choices.map((c, k) => `<button data-choice="${esc(c)}" lang="${la()}">${k + 1}. ${esc(c)}</button>`).join("")}</div>
      <div class="row">${playBtn(a, "▶ 문장 듣기")}</div>
      <div id="pr-result"></div>
    </div>`;
  }
  function answerCloze(choice) {
    const q = P.cloze;
    if (!q || q.done) return;
    q.done = true;
    const ok = choice === q.answer;
    P.score.n++; if (ok) P.score.ok++;
    document.querySelectorAll(".pr-choices button").forEach((b) => {
      b.disabled = true;
      if (b.dataset.choice === q.answer) b.classList.add("right");
      else if (b.dataset.choice === choice) b.classList.add("wrong");
    });
    const t = q.a.text;
    $(".pr-sentence").innerHTML = esc(t.slice(0, q.at)) + `<b class="${ok ? "right" : "wrong"}">${esc(q.answer)}</b>` + esc(t.slice(q.at + q.len));
    let note = q.note || "";
    if (!note && q.kind === "조사") {
      const p = LT.grammar.jaParticle[q.answer];
      if (p) note = `${q.answer} — ${p[1]} · ${p[2]}`;
    }
    if (!note && q.kind === "허사") {
      const f = LT.grammar.zhFunc[q.answer];
      if (f) note = `${q.answer} — ${f[0]} · ${f[1]}`;
    }
    if (!note && q.reading) note = `${q.answer} (${q.reading})`;
    $("#pr-result").innerHTML = `<p class="pr-pct ${ok ? "good" : "bad"}">${ok ? "정답!" : "아쉬워요. 정답은 「" + esc(q.answer) + "」"}</p>${note ? `<p class="pr-note">${esc(note)}</p>` : ""}
      <div class="row"><button class="primary" data-pr="next">다음 문제 ▶</button></div>`;
    $(".pr-score").textContent = `맞힌 수 ${P.score.ok} / ${P.score.n}`;
  }

  // ---------------------------------------------------------------- 섀도잉
  function shadowing(a) {
    const mic = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
    return `<div class="card pr-card">
      <h3>섀도잉 (따라 말하고 녹음해 비교)</h3>
      <p class="pr-sentence big" lang="${la()}">${a.tokens.map((t) => app().rubyHTML(t.ruby)).join("")}</p>
      ${koHint(a)}
      <div class="row">${playBtn(a, "▶ 원음")}</div>
      <div class="row">
        <button class="rec ${P.recording ? "on" : ""}" data-pr="rec" ${mic ? "" : "disabled"}>${P.recording ? "■ 녹음 멈추기" : "● 녹음"}</button>
        <button data-pr="mine" ${P.recUrl ? "" : "disabled"}>▶ 내 목소리</button>
        <button data-pr="both" ${P.recUrl && canPlay(a) ? "" : "disabled"}>⇄ 원음 → 내 목소리</button>
      </div>
      <p class="hint">${mic ? "녹음은 이 화면에서만 듣고 저장하지 않습니다. 처음에는 브라우저가 마이크 사용 허락을 묻습니다." : "이 브라우저에서는 마이크 녹음을 쓸 수 없습니다."}</p>
      <p class="hint" id="pr-mic-msg"></p>
    </div>`;
  }
  async function toggleRec() {
    if (P.recording) { P.recording.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const chunks = [];
      mr.ondataavailable = (e) => chunks.push(e.data);
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (P.recUrl) URL.revokeObjectURL(P.recUrl);
        P.recUrl = URL.createObjectURL(new Blob(chunks, { type: mr.mimeType }));
        P.recording = null;
        render();
      };
      mr.start();
      P.recording = mr;
      render();
    } catch (e) {
      $("#pr-mic-msg").textContent = "마이크를 쓸 수 없습니다: " + (e.name === "NotAllowedError" ? "사용이 허락되지 않았습니다 (주소창 왼쪽 아이콘에서 마이크 허용)" : e.message);
    }
  }
  function playMine(onend) {
    if (!P.recUrl) return;
    const au = new Audio(P.recUrl);
    au.onended = () => onend && onend();
    au.play();
  }

  // ---------------------------------------------------------------- 이벤트
  function bind() {
    $("#practice-modes").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-mode]");
      if (!b) return;
      P.mode = b.dataset.mode; P.cloze = null; P.score = { ok: 0, n: 0 };
      render();
    });
    const box = $("#practice");
    box.addEventListener("click", (e) => {
      const ch = e.target.closest("[data-choice]");
      if (ch) return answerCloze(ch.dataset.choice);
      const b = e.target.closest("[data-pr]");
      if (!b) return;
      const n = sents().length;
      switch (b.dataset.pr) {
        case "prev": P.i = (P.i - 1 + n) % n; P.cloze = null; return render();
        case "next": P.i = (P.i + 1) % n; P.cloze = null; return render();
        case "play": return play();
        case "play-slow": return play(0.7);
        case "check": return checkDictation();
        case "show": $("#pr-result").innerHTML = `<p class="pr-answer" lang="${la()}">${esc(current().text)}</p>${koHint(current())}`; return;
        case "rec": return toggleRec();
        case "mine": return playMine();
        case "both": return app().speakSentence(app().state.analyses.indexOf(current()), () => setTimeout(() => playMine(), 400));
      }
    });
    box.addEventListener("change", (e) => {
      if (e.target.id === "pr-shuffle") { P.shuffle = e.target.checked; newOrder(sents().length); P.cloze = null; render(); }
      if (e.target.id === "pr-hint") { P.hint = e.target.checked; render(); }
    });
    box.addEventListener("keydown", (e) => {
      if (e.target.id === "pr-input" && e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); checkDictation(); }
    });
    document.addEventListener("keydown", (e) => {
      if (app().settings.view !== "practice" || P.mode !== "cloze" || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      const k = +e.key;
      if (k >= 1 && k <= 4 && P.cloze && !P.cloze.done) answerCloze(P.cloze.choices[k - 1]);
      else if (e.key === "Enter" && P.cloze && P.cloze.done) { P.i = (P.i + 1) % sents().length; P.cloze = null; render(); }
    });
  }
  // 학습팩·본문이 바뀌면 처음부터
  function reset() { P.order = []; P.i = 0; P.cloze = null; P.score = { ok: 0, n: 0 }; }

  LT.practice = { render, bind, reset, _diff: diff };
})(window.LT);
