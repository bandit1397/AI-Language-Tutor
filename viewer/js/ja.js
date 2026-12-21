// 일본어 분석: kuromoji 형태소 분석 + 후리가나 + 문절(文節) 구조 + JMdict
"use strict";
(function (LT) {
  const G = () => LT.grammar;
  let tokenizer = null;
  let jm = null;      // { tags, words }
  let jmIndex = null; // Map 표기/읽기 → [index]

  async function load(progress) {
    if (!tokenizer) {
      progress("일본어 형태소 사전 읽는 중… (처음 한 번, 수 초 걸림)");
      await LT.loadScript("data/kuromoji.js");
      tokenizer = await new Promise((res, rej) =>
        window.LTLib.kuromoji.builder({ dicPath: "" }).build((err, t) => (err ? rej(err) : res(t))));
      delete window.__LT_DATA.kuromoji;
    }
    if (!jm) {
      progress("일본어 사전(JMdict) 읽는 중…");
      jm = await LT.data("ja-words");
      jmIndex = new Map();
      jm.words.forEach((w, i) => {
        for (const f of [...w[0], ...w[1]]) {
          const a = jmIndex.get(f);
          a ? a.push(i) : jmIndex.set(f, [i]);
        }
      });
    }
    progress("한자 사전 읽는 중…");
    await LT.han.load(true);
  }

  // ---------------------------------------------------------------- 후리가나 정렬
  // 食べる/たべる → [食:た][べる] , 日本語/にほんご → [日本語:にほんご]
  function furigana(surface, readingHira) {
    if (![...surface].some(LT.isKanji) || !readingHira) return [{ t: surface }];
    const parts = [];
    for (const ch of surface) {
      const k = LT.isKanji(ch);
      const last = parts[parts.length - 1];
      if (last && last.k === k) last.t += ch; else parts.push({ t: ch, k });
    }
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp("^" + parts.map((p) => (p.k ? "(.+?)" : esc(LT.kataToHira(p.t)))).join("") + "$");
    const m = readingHira.match(re);
    if (!m) return [{ t: surface, r: readingHira }];
    let g = 1;
    return parts.map((p) => (p.k ? { t: p.t, r: m[g++] } : { t: p.t }));
  }

  // ---------------------------------------------------------------- 문절 나누기
  const isIndependent = (t) =>
    ["名詞", "動詞", "形容詞", "副詞", "連体詞", "接続詞", "感動詞", "接頭詞", "フィラー"].includes(t.pos) &&
    t.pos_detail_1 !== "非自立" && t.pos_detail_1 !== "接尾";

  function chunk(tokens) {
    const chunks = [];
    let cur = null;
    tokens.forEach((t, i) => {
      const prev = tokens[i - 1];
      let start = isIndependent(t);
      if (start && prev) {
        if (prev.pos === "接頭詞") start = false;                                   // お + 茶
        if (prev.pos === "名詞" && t.pos === "名詞" && prev.pos_detail_1 !== "非自立") start = false; // 명사 복합어
        if (prev.pos === "名詞" && prev.pos_detail_1 === "サ変接続" && t.pos === "動詞" && t.basic_form === "する") start = false; // 勉強+する
        if (prev.pos === "動詞" && t.pos === "動詞" && prev.conjugated_form?.startsWith("連用")) start = false; // 書き+始める
      }
      if (t.pos === "記号" && cur) start = false;
      if (start || !cur) { cur = { from: i, to: i }; chunks.push(cur); } else cur.to = i;
    });
    chunks.forEach((c, idx) => {
      const next = chunks[idx + 1];
      c.role = roleOf(tokens.slice(c.from, c.to + 1), idx === chunks.length - 1 || isLastContent(chunks, idx, tokens),
        next ? tokens[next.from] : null);
    });
    return chunks;
  }
  const isLastContent = (chunks, idx, tokens) =>
    chunks.slice(idx + 1).every((c) => tokens.slice(c.from, c.to + 1).every((t) => t.pos === "記号"));

  function roleOf(toks, isLast, nextHead) {
    const content = toks.filter((t) => t.pos !== "記号");
    if (!content.length) return null;
    const last = content[content.length - 1];
    const head = content[0];
    const has = (p) => content.some((t) => t.pos === p);
    if (isLast && (has("動詞") || has("形容詞") || has("助動詞") || last.pos_detail_1 === "終助詞")) return { key: "pred", label: "서술어" };
    if (last.pos === "助詞") {
      if (last.pos_detail_1 === "接続助詞") {
        const p = G().jaParticle[last.surface_form === "で" ? "で_接続" : last.surface_form];
        return { key: "conn", label: "연결 (" + last.surface_form + ")", note: p?.[1] };
      }
      const p = G().jaParticle[last.surface_form];
      if (p) {
        const keyMap = { 주제: "topic", 주어: "subj", 목적어: "obj", 부사어: "adv", 관형어: "mod", 연결: "conn", 종결: "pred", 한정: "adv", 인용: "adv" };
        return { key: keyMap[p[0]] || "adv", label: `${p[0]} (${last.surface_form})`, note: p[1] };
      }
      return { key: "adv", label: "조사 (" + last.surface_form + ")" };
    }
    if (head.pos === "接続詞") return { key: "conn", label: "접속어" };
    if (head.pos === "感動詞") return { key: "ind", label: "독립어" };
    if (head.pos === "副詞") return { key: "adv", label: "부사어" };
    // 명사 앞에서 끝나는 동사·형용사·조동사 = 명사를 꾸미는 말 (知らない 言葉, 教えてもらった 文法)
    const endsPredicate = ["動詞", "形容詞", "助動詞"].includes(last.pos) && ["基本形", "連体形"].includes(last.conjugated_form);
    if (head.pos === "連体詞" || (!isLast && endsPredicate && nextHead && (nextHead.pos === "名詞" || nextHead.pos === "接頭詞")))
      return { key: "mod", label: "관형어 (수식)", note: "뒤의 명사를 꾸밈" };
    if (isLast) return { key: "pred", label: "서술어" };
    if (last.pos === "名詞" && last.pos_detail_1 === "副詞可能") return { key: "adv", label: "부사어 (시간 등)" };
    return null;
  }

  // ---------------------------------------------------------------- 문법 노트
  function grammarNotes(tokens) {
    const notes = [];
    const seen = new Set();
    const add = (key, title, body) => { if (!seen.has(key)) { seen.add(key); notes.push({ title, body }); } };
    for (const t of tokens) {
      if (t.pos === "助詞") {
        const k = t.pos_detail_1 === "接続助詞" && t.surface_form === "で" ? "で_接続" : t.surface_form;
        const p = G().jaParticle[k];
        if (p) add("p:" + k, `${t.surface_form} — ${G().jaPosDetail[t.pos_detail_1] || "조사"}`, `${p[1]} · ${p[2]}`);
      } else if (t.pos === "助動詞") {
        const a = G().jaAux[t.basic_form];
        if (a) add("a:" + t.basic_form, `${t.surface_form}${t.surface_form !== t.basic_form ? " (" + t.basic_form + ")" : ""} — 조동사`, `${a[0]} · ${a[1]}`);
      } else if ((t.pos === "動詞" || t.pos === "形容詞") && t.conjugated_form && t.conjugated_form !== "*") {
        add("c:" + t.surface_form,
          `${t.surface_form} ← ${t.basic_form}`,
          `${G().jaConjType(t.conjugated_type)} · ${G().jaForm[t.conjugated_form] || t.conjugated_form}`);
      }
    }
    return notes;
  }

  // ---------------------------------------------------------------- 문장 분석
  function analyze(sentence) {
    const raw = tokenizer.tokenize(sentence);
    const tokens = raw.map((t) => {
      const reading = t.reading && t.reading !== "*" ? LT.kataToHira(t.reading) : "";
      return {
        surface: t.surface_form,
        reading,
        ruby: furigana(t.surface_form, reading),
        pos: t.pos,
        posKo: [G().jaPos[t.pos] || t.pos, G().jaPosDetail[t.pos_detail_1] || ""].filter(Boolean).join(" · "),
        base: t.basic_form && t.basic_form !== "*" ? t.basic_form : t.surface_form,
        conj: t.conjugated_form && t.conjugated_form !== "*"
          ? `${G().jaConjType(t.conjugated_type)} · ${G().jaForm[t.conjugated_form] || t.conjugated_form}` : "",
        clickable: t.pos !== "記号",
        raw: t,
      };
    });
    return { text: sentence, tokens, chunks: chunk(raw), notes: grammarNotes(raw) };
  }

  // ---------------------------------------------------------------- 사전 찾기
  function lookup(token) {
    const forms = [...new Set([token.base, token.surface])];
    const baseReading = token.base === token.surface ? token.reading : null;
    const scored = new Map();
    for (const f of forms) for (const i of jmIndex.get(f) || []) {
      const w = jm.words[i];
      let s = w[2] ? 2 : 0;
      if (w[0].includes(f)) s += 2;
      if (baseReading && w[1].includes(baseReading)) s += 3;
      if (f === token.base) s += 1;
      scored.set(i, Math.max(scored.get(i) || 0, s));
    }
    return [...scored.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([i]) => {
      const w = jm.words[i];
      return {
        forms: w[0], readings: w[1], common: !!w[2],
        senses: w[3].map(([pos, gloss, note]) => ({ pos: pos.map((p) => posTag(p)).join(", "), gloss, note })),
      };
    });
  }
  const POS_KO = {
    n: "명사", v5: "5단동사", v1: "1단동사", vs: "する동사", vt: "타동사", vi: "자동사", "adj-i": "い형용사", "adj-na": "な형용사",
    "adj-no": "の형용사", adv: "부사", prt: "조사", exp: "표현", conj: "접속사", int: "감탄사", pn: "대명사", ctr: "조수사",
    aux: "보조", "aux-v": "조동사", "aux-adj": "보조형용사", suf: "접미사", pref: "접두사", num: "수사", "adj-pn": "연체사", vk: "カ변동사",
  };
  function posTag(code) {
    if (POS_KO[code]) return POS_KO[code];
    for (const k of Object.keys(POS_KO)) if (code.startsWith(k)) return POS_KO[k];
    return jm.tags[code] || code;
  }

  LT.ja = { load, analyze, lookup, furigana, speechLang: "ja-JP" };
})(window.LT);
