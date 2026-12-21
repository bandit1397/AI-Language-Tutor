// 한자 정보: 한국 훈음, 병음, 획수, 부수, 번체/간체/구자체, 한국 한자어 대응
"use strict";
(function (LT) {
  const H = { han: null, ko: null, kanji: null };
  // 강희 214부수 (U+2F00 ~ U+2FD5)
  const radicalChar = (n) => (n >= 1 && n <= 214 ? String.fromCodePoint(0x2f00 + n - 1) : "");

  LT.han = {
    async load(withKanjidic) {
      H.han ??= await LT.data("han");
      H.ko ??= await LT.data("ko-hanjaeo");
      if (withKanjidic) H.kanji ??= await LT.data("ja-kanji");
    },

    // 한국식 정자(正字)로 바꿀 후보: 자기 자신 + 번체 + 구자체/이체자
    variants(ch) {
      const r = H.han?.[ch];
      const list = [ch];
      if (r) for (const v of [...(r[6] || ""), ...(r[8] || "")]) if (!list.includes(v)) list.push(v);
      return list;
    },

    // 한국 훈음: 자기 자신에 없으면 이체자에서 찾는다 (学→學 "배울 학", 楽→樂)
    koreanHun(ch) {
      for (const v of this.variants(ch)) {
        const r = H.han?.[v];
        if (r && r[0].length) return { form: v, hun: r[0] };
      }
      for (const v of this.variants(ch)) {
        const r = H.han?.[v];
        if (r && r[1].length) return { form: v, hun: r[1] };
      }
      return null;
    },

    info(ch) {
      const r = H.han?.[ch];
      const k = H.kanji?.[ch];
      const ko = this.koreanHun(ch);
      return {
        ch,
        koForm: ko?.form !== ch ? ko?.form : "",
        koHun: ko?.hun || [],
        mandarin: r?.[2] || "",
        enDef: r?.[3] || "",
        strokes: k?.[3] || r?.[4] || 0,
        radical: r?.[5] ? `${radicalChar(r[5])} (${r[5]}번)` : "",
        trad: r?.[6] || "",
        simp: r?.[7] || "",
        other: r?.[8] || "",
        // 일본어 (KANJIDIC2)
        on: k?.[0] || [], kun: k?.[1] || [], jaMean: k?.[2] || [],
        grade: k?.[4] || 0, jlptOld: k?.[5] || 0, freq: k?.[6] || 0,
      };
    },

    // 한국 한자어 찾기: 日本語 勉強 / 中文 学习 → 學習 "학습"
    koreanWord(word) {
      if (!H.ko) return null;
      const chars = [...word];
      if (chars.length < 2 || chars.length > 6 || !chars.every(LT.isHan)) return null;
      const options = chars.map((c) => this.variants(c).slice(0, 4));
      let combos = [""];
      for (const opts of options) {
        const next = [];
        for (const c of combos) for (const o of opts) next.push(c + o);
        combos = next.slice(0, 256);
      }
      for (const w of combos) if (H.ko[w]) return { form: w, reading: H.ko[w].join(", ") };
      return null;
    },
  };
})(window.LT);
