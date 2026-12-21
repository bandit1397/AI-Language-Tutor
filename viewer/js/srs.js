// FSRS-5 간격 반복 (Free Spaced Repetition Scheduler, 기본 매개변수)
// 카드마다 '기억 안정도(S, 일)'와 '어려움(D, 1~10)'을 두고, 목표 기억률 90% 가 되는 날에 다시 묻는다.
// 평가: 1 모름 · 2 어려움 · 3 알았음 · 4 쉬움
"use strict";
(function (LT) {
  const W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
    1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
  const DECAY = -0.5;
  const FACTOR = Math.pow(0.9, 1 / DECAY) - 1; // 19/81
  const RETENTION = 0.9;
  const DAY = 86400000;
  const MAX_DAYS = 365 * 3;
  const AGAIN_MIN = 10; // 모름 → 10분 뒤 다시

  const clampD = (d) => Math.min(10, Math.max(1, d));
  const initS = (g) => Math.max(0.1, W[g - 1]);
  const initD = (g) => clampD(W[4] - Math.exp(W[5] * (g - 1)) + 1);
  const retrievability = (t, s) => Math.pow(1 + FACTOR * t / s, DECAY);
  const intervalDays = (s) => Math.min(MAX_DAYS, Math.max(1, Math.round(s / FACTOR * (Math.pow(RETENTION, 1 / DECAY) - 1))));

  function nextD(d, g) {
    const d1 = d - W[6] * (g - 3) * (10 - d) / 9; // 선형 감쇠
    return clampD(W[7] * initD(4) + (1 - W[7]) * d1); // 평균 회귀
  }
  function recallS(d, s, r, g) {
    const hard = g === 2 ? W[15] : 1, easy = g === 4 ? W[16] : 1;
    return s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp(W[10] * (1 - r)) - 1) * hard * easy);
  }
  function forgetS(d, s, r) {
    return Math.min(s, W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r)));
  }
  const shortTermS = (s, g) => s * Math.exp(W[17] * (g - 3 + W[18]));

  // 예전 상자(Leitner) 카드를 FSRS 상태로: 상자 단계에 맞는 안정도로 시작
  const BOX_DAYS = [0, 1, 3, 7, 14, 30, 60, 120];
  function ensure(card) {
    if (card.srs) return card.srs;
    if (card.box) return { s: BOX_DAYS[card.box] || 1, d: 5, last: card.due - (BOX_DAYS[card.box] || 1) * DAY, reps: card.box };
    return null; // 새 카드
  }

  // 평가 결과를 미리 계산 (버튼에 '2일 후' 등을 보여 주려고)
  function preview(card, g, now = Date.now()) {
    const st = ensure(card);
    let s, d;
    if (!st) { s = initS(g); d = initD(g); }
    else {
      const elapsed = Math.max(0, (now - st.last) / DAY);
      if (elapsed < 1) { s = shortTermS(st.s, g); d = nextD(st.d, g); }
      else {
        const r = retrievability(elapsed, st.s);
        d = nextD(st.d, g);
        s = g === 1 ? forgetS(st.d, st.s, r) : recallS(st.d, st.s, r, g);
      }
    }
    const due = g === 1 ? now + AGAIN_MIN * 60000 : now + intervalDays(s) * DAY;
    return { srs: { s, d, last: now, reps: ((st && st.reps) || 0) + 1, lapses: ((st && st.lapses) || 0) + (g === 1 ? 1 : 0) }, due };
  }
  function grade(card, g, now = Date.now()) {
    const p = preview(card, g, now);
    card.srs = p.srs;
    card.due = p.due;
    card.box = Math.min(7, Math.round(Math.log2(1 + p.srs.s))); // 예전 화면 호환용
    return card;
  }
  function label(ms) {
    const m = ms / 60000;
    if (m < 60) return `${Math.max(1, Math.round(m))}분`;
    const d = ms / DAY;
    if (d < 1) return `${Math.round(m / 60)}시간`;
    if (d < 31) return `${Math.round(d)}일`;
    if (d < 365) return `${Math.round(d / 30)}개월`;
    return `${(d / 365).toFixed(1)}년`;
  }
  // 지금 기억하고 있을 확률(%)
  function recallNow(card, now = Date.now()) {
    const st = ensure(card);
    if (!st) return null;
    return Math.round(100 * retrievability(Math.max(0, (now - st.last) / DAY), st.s));
  }

  LT.srs = { grade, preview, label, recallNow, ensure };
})(typeof window !== "undefined" ? window.LT : (globalThis.LT = globalThis.LT || {}));
