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

  // ---------------------------------------------------------------- 숫자 + 조수사 읽기 (12月 → じゅうにがつ, 1日 → ついたち, 3本 → さんぼん)
  const DIGIT = ["", "いち", "に", "さん", "よん", "ご", "ろく", "なな", "はち", "きゅう"];
  const KNUM = { "〇": 0, "零": 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const KUNIT = { 十: 10, 百: 100, 千: 1000 };
  function parseNumber(s) {
    s = s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/,/g, "");
    if (/^\d+$/.test(s)) return +s;
    // 500万, 1億2000万 처럼 아라비아 숫자 + 万·億
    if (/^(\d+[億万]?)+$/.test(s) && /[億万]/.test(s)) {
      let total = 0;
      for (const [, d, u] of s.matchAll(/(\d+)([億万]?)/g)) total += +d * (u === "億" ? 1e8 : u === "万" ? 1e4 : 1);
      return total;
    }
    if (!/^[〇零一二三四五六七八九十百千万億]+$/.test(s)) return null;
    let total = 0, section = 0, cur = 0;
    for (const c of s) {
      if (c in KNUM) cur = KNUM[c];
      else if (c in KUNIT) { section += (cur || 1) * KUNIT[c]; cur = 0; }
      else { total += (section + cur) * (c === "万" ? 1e4 : 1e8); section = cur = 0; }
    }
    return total + section + cur;
  }
  function under10000(n) {
    let r = "";
    const th = Math.floor(n / 1000), hu = Math.floor(n / 100) % 10, te = Math.floor(n / 10) % 10, on = n % 10;
    if (th) r += ({ 1: "せん", 3: "さんぜん", 8: "はっせん" })[th] || DIGIT[th] + "せん";
    if (hu) r += ({ 1: "ひゃく", 3: "さんびゃく", 6: "ろっぴゃく", 8: "はっぴゃく" })[hu] || DIGIT[hu] + "ひゃく";
    if (te) r += (te === 1 ? "" : DIGIT[te]) + "じゅう";
    if (on) r += DIGIT[on];
    return r;
  }
  function numReading(n) {
    if (n === 0) return "ぜろ";
    let r = "";
    const oku = Math.floor(n / 1e8), man = Math.floor(n / 1e4) % 1e4, rest = n % 1e4;
    if (oku) r += under10000(oku) + "おく";
    if (man) r += under10000(man) + "まん";
    return r + under10000(rest);
  }
  // 조수사: [기본 읽기, 종류]  p=は행(ぷ/ぼ) k=か행 s=さ행 t=た행 b=그대로
  const COUNTERS = {
    年: ["ねん", "b"], 月: ["がつ", "b"], 日: ["にち", "b"], 時: ["じ", "b"], 人: ["にん", "b"], 円: ["えん", "b"],
    分: ["ふん", "p"], 本: ["ほん", "p"], 杯: ["はい", "p"], 匹: ["ひき", "p"], 分間: ["ふんかん", "p"],
    回: ["かい", "k"], 個: ["こ", "k"], 階: ["かい", "k"], ヶ月: ["かげつ", "k"], か月: ["かげつ", "k"], カ月: ["かげつ", "k"], 課: ["か", "k"], 軒: ["けん", "k"],
    冊: ["さつ", "s"], 歳: ["さい", "s"], 才: ["さい", "s"], 週間: ["しゅうかん", "s"], 足: ["そく", "s"],
    点: ["てん", "t"], 頭: ["とう", "t"], 通: ["つう", "t"],
    時間: ["じかん", "b"], 年間: ["ねんかん", "b"], 日間: ["にちかん", "b"], 枚: ["まい", "b"], 台: ["だい", "b"],
    名: ["めい", "b"], 番: ["ばん", "b"], 度: ["ど", "b"], 倍: ["ばい", "b"], 割: ["わり", "b"], 秒: ["びょう", "b"], 号: ["ごう", "b"],
  };
  const DAYS = { 1: "ついたち", 2: "ふつか", 3: "みっか", 4: "よっか", 5: "いつか", 6: "むいか", 7: "なのか", 8: "ようか", 9: "ここのか", 10: "とおか", 14: "じゅうよっか", 20: "はつか", 24: "にじゅうよっか" };
  const GEM = { いち: "いっ", ろく: "ろっ", はち: "はっ", じゅう: "じゅっ", ひゃく: "ひゃっ" };
  const P = { ふ: "ぷ", ほ: "ぽ", は: "ぱ", ひ: "ぴ" }, B = { ふ: "ぷ", ほ: "ぼ", は: "ば", ひ: "び" };

  function counterReading(n, counter, isDate) {
    if (counter === "日" && DAYS[n] && (isDate || n !== 1)) return DAYS[n];
    if (counter === "日" && n === 1) return "いちにち";
    if (counter === "人" && n === 1) return "ひとり";
    if (counter === "人" && n === 2) return "ふたり";
    if ((counter === "歳" || counter === "才") && n === 20) return "はたち";
    const [base, type] = COUNTERS[counter];
    // 마지막 구성 요소(일의 자리 숫자, じゅう, ひゃく …)에 소리 변화가 붙는다
    let full = numReading(n), last = "";
    for (const w of ["じゅう", "ひゃく", "びゃく", "ぴゃく", "せん", "ぜん", "まん", "おく", ...DIGIT.filter(Boolean)]) if (full.endsWith(w)) { last = w; break; }
    let head = full.slice(0, full.length - last.length);
    const d = n % 10;
    if (type === "b") {
      if (d === 4 && last === "よん" && ["年", "時", "円", "人", "時間", "年間"].includes(counter)) last = "よ";
      if (d === 4 && last === "よん" && counter === "月") last = "し";
      if (d === 7 && last === "なな" && ["月", "時"].includes(counter)) last = "しち";
      if (d === 9 && last === "きゅう" && ["月", "時", "時間"].includes(counter)) last = "く";
      return head + last + base;
    }
    const gem = GEM[last] && !(type !== "k" && last === "ろく");
    if (type === "p") {
      if (gem || last === "ろく") return head + (GEM[last] || "ろっ") + P[base[0]] + base.slice(1);
      if (last.endsWith("ん") || last === "さん") {
        const tbl = counter.startsWith("分") ? P : (last === "よん" ? null : B);
        return head + last + (tbl ? tbl[base[0]] + base.slice(1) : base);
      }
      return head + last + base;
    }
    if (gem) return head + GEM[last] + base;
    if (type === "k" && last === "さん" && (counter === "階" || counter === "軒")) return head + last + (counter === "階" ? "がい" : "げん");
    return head + last + base;
  }

  // kuromoji 토큰 목록에서 [수사…][조수사] 를 한 토큰으로 합친다
  function mergeCounters(raw) {
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const t = raw[i];
      if (t.pos === "名詞" && t.pos_detail_1 === "数") {
        let j = i;
        while (j < raw.length && raw[j].pos === "名詞" && raw[j].pos_detail_1 === "数") j++;
        const c = raw[j];
        const numStr = raw.slice(i, j).map((x) => x.surface_form).join("");
        const n = parseNumber(numStr);
        if (c && n != null && n > 0 && COUNTERS[c.surface_form]) {
          const prevIsMonth = out.length && /月$/.test(out[out.length - 1].surface_form);
          const reading = counterReading(n, c.surface_form, prevIsMonth || c.surface_form === "日" && /月/.test(raw[i - 1]?.surface_form || ""));
          out.push({
            surface_form: numStr + c.surface_form, pos: "名詞", pos_detail_1: "数", pos_detail_2: "助数詞",
            basic_form: c.surface_form, reading: reading.replace(/[\u3041-\u3096]/g, (h) => String.fromCharCode(h.charCodeAt(0) + 0x60)),
            conjugated_type: "*", conjugated_form: "*", _counter: { num: numStr, counter: c.surface_form },
          });
          i = j;
          continue;
        }
      }
      out.push(t);
    }
    return out;
  }

  // ---------------------------------------------------------------- 읽기 보정 (학습팩의 Sudachi 읽기)
  // yomi: {s: Sudachi 조각, u: UniDic 조각}  조각 = [시작, 끝, "ひらがな", "품사"]
  // kuromoji 단어 하나를 조각과 가나로 빈틈없이 덮을 수 있으면 그 분석기의 읽기 후보가 된다.
  // kuromoji · Sudachi · UniDic 세 읽기 중 둘 이상 같은 것, 셋 다 다르면 Sudachi.
  const HAS_KANJI = /[\u3400-\u9fff\uf900-\ufaff々〆]/;
  const toKata = (s) => s.replace(/[\u3041-\u3096]/g, (h) => String.fromCharCode(h.charCodeAt(0) + 0x60));
  const VERBAL = ["動詞", "形容詞", "助動詞"];
  function candidate(t, a, b, sentence, spans) {
    if (!spans || !spans.length) return null;
    if (spans.some((y) => y[0] < b && y[1] > a && (y[0] < a || y[1] > b))) return null; // 단어 경계를 가로지름
    const parts = spans.filter((y) => y[0] >= a && y[1] <= b);
    if (!parts.length) return null;
    // 활용어는 같은 계열로 분석했을 때만 (泣き出さ 를 泣き+出+さん 으로 본 경우 등은 버림)
    if ((t.pos === "動詞" || t.pos === "形容詞") && parts.some((y) => !VERBAL.includes(y[3]))) return null;
    let r = "", i = a;
    while (i < b) {
      const y = parts.find((p) => p[0] === i);
      if (y) { r += y[2]; i = y[1]; continue; }
      if (HAS_KANJI.test(sentence[i])) return null;
      r += LT.kataToHira(sentence[i]);
      i++;
    }
    return r || null;
  }
  // 첫 글자의 탁음만 다르면(帰り かえり/がえり, 連濁) 같은 읽기로 본다
  const unvoice = (s) => s.normalize("NFD").replace(/[\u3099\u309a]/g, "").normalize("NFC");
  const sameButRendaku = (x, y) => x !== y && x.slice(1) === y.slice(1) && unvoice(x[0]) === unvoice(y[0]);
  function applyYomi(raw, sentence, yomi) {
    if (!yomi) return 0;
    if (Array.isArray(yomi)) yomi = { s: yomi };
    let pos = 0, fixed = 0;
    for (const t of raw) {
      const a = pos, b = pos + t.surface_form.length;
      pos = b;
      if (t._counter || !HAS_KANJI.test(t.surface_form)) continue;
      const k = LT.kataToHira(t.reading || "");
      const s = candidate(t, a, b, sentence, yomi.s);
      const u = candidate(t, a, b, sentence, yomi.u);
      const g = candidate(t, a, b, sentence, yomi.g);   // Gemini (문맥을 보는 큰 AI) — 있으면 가장 믿는다
      let pick = k;
      if (s && (s === u || (s !== k && u !== k))) pick = s;      // Sudachi 가 UniDic 과 같거나, 셋 다 다름
      else if (u && u !== k && !s) pick = u;                     // Sudachi 후보가 없을 때만 UniDic 단독
      if (g && g.length >= t.surface_form.length / 2) pick = g; // Gemini 읽기 (지나치게 짧은 답은 버림)
      if (k && pick !== k && sameButRendaku(pick, k)) pick = k;  // 연탁 차이(ふるさと帰り がえり)는 kuromoji(문맥) 유지
      if (pick && pick !== k) { t.reading = toKata(pick); fixed++; }
    }
    return fixed;
  }

  // ---------------------------------------------------------------- 문장 분석
  function analyze(sentence, yomi) {
    const raw = mergeCounters(tokenizer.tokenize(sentence));
    applyYomi(raw, sentence, yomi);
    const tokens = raw.map((t) => {
      const reading = t.reading && t.reading !== "*" ? LT.kataToHira(t.reading) : "";
      return {
        surface: t.surface_form,
        reading,
        ruby: furigana(t.surface_form, reading),
        pos: t.pos,
        posKo: t._counter ? `수사 + 조수사 (${t._counter.num} + ${t._counter.counter})`
          : [G().jaPos[t.pos] || t.pos, G().jaPosDetail[t.pos_detail_1] || ""].filter(Boolean).join(" · "),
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

  LT.ja = { load, analyze, lookup, furigana, counterReading, speechLang: "ja-JP" };
})(window.LT);
