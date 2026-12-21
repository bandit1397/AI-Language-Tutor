// 중국어 분석: CC-CEDICT 기반 단어 분리 + pinyin-pro 병음(성조 변화 포함) + 기능어 문법 노트
"use strict";
(function (LT) {
  let ced = null;      // [[번체, 간체, 병음, 뜻], ...]
  let index = null;    // Map 단어 → [index]
  let maxLen = 1;

  async function load(progress) {
    if (!ced) {
      progress("중국어 사전(CC-CEDICT) 읽는 중…");
      ced = await LT.data("zh-words");
      index = new Map();
      ced.forEach((e, i) => {
        for (const f of new Set([e[0], e[1]])) {
          const a = index.get(f);
          a ? a.push(i) : index.set(f, [i]);
          maxLen = Math.max(maxLen, [...f].length);
        }
      });
      maxLen = Math.min(maxLen, 8);
    }
    progress("한자 사전 읽는 중…");
    await LT.han.load(false);
  }

  const PARTICLES = new Set([..."了的吗呢吧啊着过地得嘛呀"]);

  // 단어 분리: 사전 단어 수가 가장 적게 되도록 (동적 계획법)
  function segment(chars) {
    const n = chars.length;
    const best = new Array(n + 1).fill(Infinity);
    const next = new Array(n + 1).fill(n);
    best[n] = 0;
    for (let i = n - 1; i >= 0; i--) {
      if (!LT.isHan(chars[i])) {
        // 한자가 아닌 연속 구간(영문·숫자)은 한 덩어리, 문장부호는 한 글자씩
        let j = i + 1;
        if (/[A-Za-z0-9０-９Ａ-Ｚａ-ｚ.%]/.test(chars[i])) while (j < n && /[A-Za-z0-9０-９Ａ-Ｚａ-ｚ.%]/.test(chars[j])) j++;
        best[i] = best[j] + 1; next[i] = j;
        continue;
      }
      // 짧은 것부터 시도 + 같은 점수면 먼저 찾은 것 유지 → 뒤쪽 단어가 길어짐 (역방향 최장 일치: 说|中文, 不是说中|文)
      for (let len = 1, lim = Math.min(maxLen, n - i); len <= lim; len++) {
        const w = chars.slice(i, i + len).join("");
        if (len > 1 && !index.has(w)) continue;
        // 조사(了·的·吗 …)는 따로 떼는 쪽을 약간 우대 (看完|了)
        const c = best[i + len] + 1 - (len === 1 && PARTICLES.has(w) ? 0.1 : 0);
        if (c < best[i]) { best[i] = c; next[i] = i + len; }
      }
    }
    const words = [];
    for (let i = 0; i < n; i = next[i]) words.push([i, next[i]]);
    return words;
  }

  function analyze(sentence) {
    const chars = [...sentence];
    const py = window.LTLib.pinyin(sentence, { type: "all" });
    const aligned = py.length === chars.length;
    const tokens = segment(chars).map(([a, b]) => {
      const surface = chars.slice(a, b).join("");
      const ruby = [];
      const sylls = [];
      for (let i = a; i < b; i++) {
        const p = aligned ? py[i] : null;
        if (p && p.isZh && p.pinyin) { ruby.push({ t: chars[i], r: p.pinyin, tone: p.num }); sylls.push(p.pinyin); }
        else ruby.push({ t: chars[i] });
      }
      const isZh = [...surface].some(LT.isHan);
      return {
        surface, reading: sylls.join(" "), ruby, base: surface,
        posKo: "", conj: "", clickable: isZh, tones: ruby.map((r) => r.tone || 0),
      };
    });
    return { text: sentence, tokens, chunks: null, notes: notes(sentence, tokens) };
  }

  function notes(sentence, tokens) {
    const F = LT.grammar.zhFunc;
    const out = [];
    const seen = new Set();
    const add = (k) => { if (!seen.has(k) && F[k]) { seen.add(k); out.push({ title: `${k} — ${F[k][0]}`, body: F[k][1] }); } };
    for (const t of tokens) if (F[t.surface]) add(t.surface);
    // 짝을 이루는 구문 (因为…所以 등)
    for (const k of Object.keys(F)) if ([...k].length > 1 && sentence.includes(k)) add(k);
    if (/是.+的/.test(sentence)) {
      if (!seen.has("是…的")) { seen.add("是…的"); out.push({ title: "是…的 — 강조 구문", body: "이미 일어난 일의 시간·장소·방식·행위자를 강조" }); }
    }
    return out;
  }

  function lookup(token) {
    const ids = index.get(token.surface) || [];
    const spoken = token.reading.replace(/[āáǎà]/g, "a").replace(/[ēéěè]/g, "e").replace(/[īíǐì]/g, "i")
      .replace(/[ōóǒò]/g, "o").replace(/[ūúǔù]/g, "u").replace(/[ǖǘǚǜ]/g, "ü").toLowerCase();
    const plain = (p) => p.replace(/[1-5]/g, "").replace(/u:/g, "ü").toLowerCase();
    return ids
      .map((i) => ced[i])
      .map((e) => ({ e, s: (plain(e[2]) === spoken ? 2 : 0) + (e[2][0] === e[2][0].toLowerCase() ? 1 : 0) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 6)
      .map(({ e }) => ({
        trad: e[0], simp: e[1], pinyin: LT.numToMark(e[2]), tones: e[2].split(" ").map(LT.toneOf),
        proper: e[2][0] !== e[2][0].toLowerCase(), gloss: e[3],
      }));
  }

  LT.zh = { load, analyze, lookup, speechLang: "zh-CN" };
})(window.LT);
