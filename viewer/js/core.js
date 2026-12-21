// 공통: 데이터 로딩, 저장소, 음성, 유틸
"use strict";
window.LT = window.LT || {};

(function (LT) {
  // ---------------------------------------------------------------- 데이터 로딩
  // data/*.js 는 window.__LT_DATA[name] 에 base64(gzip(JSON)) 을 넣는다.
  // <script> 로 읽으므로 file:// 에서도 동작한다 (fetch/XHR 은 file:// 에서 막힘).
  const scriptCache = {};
  function loadScript(src) {
    return (scriptCache[src] ??= new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error(src + " 파일을 읽을 수 없습니다. 사전 데이터가 viewer/data 폴더에 있는지 확인하세요."));
      document.head.appendChild(s);
    }));
  }

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  const dataCache = {};
  LT.data = function (name) {
    return (dataCache[name] ??= (async () => {
      await loadScript(`data/${name}.js`);
      const b64 = window.__LT_DATA[name];
      const stream = new Blob([b64ToBytes(b64)]).stream().pipeThrough(new DecompressionStream("gzip"));
      const json = JSON.parse(await new Response(stream).text());
      delete window.__LT_DATA[name]; // base64 원본은 메모리에서 해제
      return json;
    })());
  };
  LT.loadScript = loadScript;

  // ---------------------------------------------------------------- 저장소 (localStorage)
  LT.store = {
    get(key, def) {
      try { const v = localStorage.getItem("lt." + key); return v == null ? def : JSON.parse(v); }
      catch { return def; }
    },
    set(key, val) { localStorage.setItem("lt." + key, JSON.stringify(val)); },
  };

  // ---------------------------------------------------------------- 음성 (PC에 설치된 음성만 사용)
  // 사무실 PC에 일본어·중국어 음성이 없으면 사용할 수 없다 → 4단계 학습팩 MP3 로 대체.
  const speech = {
    voices: [],
    ready: false,
    listeners: [],
    refresh() {
      if (!("speechSynthesis" in window)) return;
      this.voices = speechSynthesis.getVoices();
      this.ready = true;
      this.listeners.forEach((f) => f());
    },
    voiceFor(lang) {
      const pref = lang === "ja" ? /^ja/i : /^(zh|cmn)/i;
      const list = this.voices.filter((v) => pref.test(v.lang));
      // 오프라인에서 쓸 수 있는 로컬 음성을 우선
      return list.find((v) => v.localService) || list[0] || null;
    },
    speak(text, lang, rate = 1, onend) {
      const v = this.voiceFor(lang);
      if (!v) return false;
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.voice = v;
      u.lang = v.lang;
      u.rate = rate;
      if (onend) u.onend = u.onerror = onend;
      speechSynthesis.speak(u);
      return true;
    },
    stop() { if ("speechSynthesis" in window) speechSynthesis.cancel(); },
  };
  if ("speechSynthesis" in window) {
    speechSynthesis.onvoiceschanged = () => speech.refresh();
    setTimeout(() => speech.refresh(), 300);
  }
  LT.speech = speech;

  // ---------------------------------------------------------------- 유틸
  LT.esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  LT.kataToHira = (s) => String(s || "").replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  LT.isKanji = (c) => /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3005\u3006\u30f6]/.test(c) || (c.codePointAt(0) >= 0x20000 && c.codePointAt(0) <= 0x3134f);
  LT.isHan = (c) => /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(c) || (c.codePointAt(0) >= 0x20000 && c.codePointAt(0) <= 0x3134f);

  // 문장 나누기 (。！？!? 와 줄바꿈 기준, 닫는 괄호는 앞 문장에 붙임)
  // builder/ocr.py 의 split_sentences 와 같은 규칙 (바꿀 때 둘 다 고칠 것)
  const TERM = "。．！？!?", CLOSE = "」』）)\"”’", NO_CUT_AFTER = "とっ、，";
  LT.splitSentences = function (text) {
    const out = [];
    for (const para of String(text).replace(/\r/g, "").split(/\n+/)) {
      const c = [...para];
      let start = 0, i = 0;
      while (i < c.length) {
        if (!TERM.includes(c[i])) { i++; continue; }
        let j = i;
        while (j < c.length && TERM.includes(c[j])) j++;
        while (j < c.length && CLOSE.includes(c[j])) j++;
        if (j >= c.length || !NO_CUT_AFTER.includes(c[j])) {
          const s = c.slice(start, j).join("").trim();
          if (s) out.push(s);
          start = j;
        }
        i = j;
      }
      const s = c.slice(start).join("").trim();
      if (s) out.push(s);
    }
    return out;
  };

  // 병음 숫자표기 → 성조부호 (CC-CEDICT 용: "xue2 xi2" → "xué xí")
  LT.numToMark = function (syl) {
    return String(syl).split(" ").map((s) => {
      const m = s.match(/^([a-zü:]+)([1-5])$/i);
      if (!m) return s.replace(/u:/g, "ü");
      let [, body, tone] = m;
      body = body.replace(/u:/gi, "ü").replace(/v/g, "ü");
      if (tone === "5") return body;
      const marks = { a: "āáǎà", e: "ēéěè", i: "īíǐì", o: "ōóǒò", u: "ūúǔù", ü: "ǖǘǚǜ" };
      const lower = body.toLowerCase();
      let idx = lower.search(/[ae]/);
      if (idx < 0) idx = lower.indexOf("ou");
      if (idx < 0) for (let i = lower.length - 1; i >= 0; i--) if ("aeiouü".includes(lower[i])) { idx = i; break; }
      if (idx < 0) return body;
      const ch = lower[idx];
      const marked = marks[ch][+tone - 1];
      return body.slice(0, idx) + (body[idx] === ch ? marked : marked.toUpperCase()) + body.slice(idx + 1);
    }).join(" ");
  };
  LT.toneOf = (syl) => { const m = String(syl).match(/([1-5])$/); return m ? +m[1] % 5 : 0; };
})(window.LT);
