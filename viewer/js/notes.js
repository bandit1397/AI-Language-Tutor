// 학습자 수정란: 문장마다 메모·수정 내용을 적어 둔다
//  - 집 수정: 집 PC 에서 쓰고 viewer/packs/notes.js 파일에 저장 → packs 폴더를 복사하면 사무실에서도 보인다
//  - 이 PC 메모(사무실 추가): 그 PC 의 브라우저에만 저장 (단어장 백업 파일에 포함)
// 학습팩을 다시 만들어 문장이 조금 바뀌어도, 비슷한 문장을 찾아 이어 붙인다.
"use strict";
(function (LT) {
  const FILE = "notes.js";
  const PREFIX = "window.__LT_NOTES=";

  // ---------------------------------------------------------------- 이 PC 가 집 PC 인가 (파일로 저장)
  const home = {
    get on() { return !!LT.store.get("homePC", false); },
    set on(v) { LT.store.set("homePC", !!v); },
  };

  // ---------------------------------------------------------------- 저장된 내용
  // 구조: { packId: { 문장글: { sid, text, note, t } } }  (note 가 "" 이면 지운 표시)
  const fileData = () => (window.__LT_NOTES && window.__LT_NOTES.packs) || {};
  const clone = (o) => JSON.parse(JSON.stringify(o || {}));

  function mergeInto(out, src) {
    for (const [pid, m] of Object.entries(src || {})) {
      for (const [k, r] of Object.entries(m || {})) {
        const cur = (out[pid] ||= {})[k];
        if (!cur || (r.t || 0) >= (cur.t || 0)) out[pid][k] = r;
      }
    }
    return out;
  }
  function prune(o) {
    for (const pid of Object.keys(o)) {
      for (const k of Object.keys(o[pid])) if (!o[pid][k] || !o[pid][k].note) delete o[pid][k];
      if (!Object.keys(o[pid]).length) delete o[pid];
    }
    return o;
  }
  // 집 수정 = notes.js 파일 + (집 PC 라면) 아직 파일에 못 쓴 것
  function all(kind) {
    if (kind === "local") return prune(clone(LT.store.get("notesLocal", {})));
    return prune(mergeInto(clone(fileData()), LT.store.get("notesHome", {})));
  }

  // ---------------------------------------------------------------- 문장 찾기
  function bigrams(s) {
    const t = String(s).replace(/\s+/g, "");
    const m = new Map();
    for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); }
    return { m, n: Math.max(t.length - 1, 0) };
  }
  function similar(a, b) {
    if (a === b) return 1;
    const A = bigrams(a), B = bigrams(b);
    if (!A.n || !B.n) return 0;
    let hit = 0;
    for (const [g, c] of A.m) hit += Math.min(c, B.m.get(g) || 0);
    return (2 * hit) / (A.n + B.n);
  }
  // 학습팩 문장 번호 (못 찾으면 -1)
  function resolve(pack, rec) {
    const ss = pack.sentences;
    let i = ss.findIndex((s) => s.text === rec.text);
    if (i >= 0) return i;
    i = ss.findIndex((s) => s.id === rec.sid);
    if (i >= 0 && similar(ss[i].text, rec.text) >= 0.5) return i;
    let best = -1, score = 0.7;
    ss.forEach((s, k) => { const v = similar(s.text, rec.text); if (v > score) { score = v; best = k; } });
    return best;
  }

  // 학습팩의 문장마다 { home, local } , 그리고 문장을 못 찾은 것
  function forPack(pack) {
    const map = pack.sentences.map(() => ({ home: null, local: null }));
    const orphans = [];
    for (const kind of ["home", "local"]) {
      const m = all(kind)[pack.id] || {};
      for (const rec of Object.values(m)) {
        const i = resolve(pack, rec);
        if (i < 0) { orphans.push(Object.assign({ kind }, rec)); continue; }
        const cur = map[i][kind];
        if (!cur) map[i][kind] = Object.assign({}, rec, { keys: [rec.text] });
        else { cur.note += "\n" + rec.note; cur.keys.push(rec.text); } // 두 기록이 한 문장으로 모이면 합쳐 보여 준다
      }
    }
    return { map, orphans };
  }

  // ---------------------------------------------------------------- 저장
  // sentence: 학습팩 문장 {id, text}, old: 이 문장에 붙어 있던 기록(문장이 바뀌었으면 옛 글로 저장돼 있음)
  async function save(kind, packId, sentence, note, old) {
    const rec = { sid: sentence.id, text: sentence.text, note: String(note || "").replace(/\s+$/, ""), t: Date.now() };
    const key = kind === "local" ? "notesLocal" : "notesHome";
    const store = LT.store.get(key, {});
    const m = (store[packId] ||= {});
    for (const k of (old && old.keys) || []) if (k !== rec.text) m[k] = { sid: old.sid, text: k, note: "", t: rec.t }; // 옛 글 기록은 지움
    m[rec.text] = rec;
    LT.store.set(key, store);
    if (kind === "local") return { ok: true, msg: "이 PC 에 저장했습니다." };
    return writeFile();
  }

  // ---------------------------------------------------------------- notes.js 파일 쓰기 (집 PC)
  const canWrite = () => typeof window.showDirectoryPicker === "function";

  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("lt-notes", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("h");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function idbGet(k) {
    const db = await idb();
    return new Promise((res) => { const q = db.transaction("h").objectStore("h").get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
  }
  async function idbSet(k, v) {
    const db = await idb();
    return new Promise((res) => { const tx = db.transaction("h", "readwrite"); tx.objectStore("h").put(v, k); tx.oncomplete = () => res(); tx.onerror = () => res(); });
  }

  async function packsDir(pick) {
    let dir = await idbGet("packs").catch(() => null);
    if (!dir || pick) {
      dir = await window.showDirectoryPicker({ id: "lt-packs", mode: "readwrite" });
      // viewer 폴더를 골랐으면 그 안의 packs
      if (!(await dir.getFileHandle("index.js").then(() => true, () => false))) {
        const sub = await dir.getDirectoryHandle("packs").catch(() => null);
        if (!sub || !(await sub.getFileHandle("index.js").then(() => true, () => false)))
          throw new Error("viewer 안의 packs 폴더를 골라 주세요. (index.js 가 들어 있는 폴더)");
        dir = sub;
      }
      await idbSet("packs", dir);
    }
    if ((await dir.queryPermission({ mode: "readwrite" })) !== "granted" &&
        (await dir.requestPermission({ mode: "readwrite" })) !== "granted")
      throw new Error("저장을 허용하지 않았습니다.");
    return dir;
  }

  function parse(text) {
    const s = text.trim();
    if (!s.startsWith(PREFIX)) return {};
    try { return JSON.parse(s.slice(PREFIX.length).replace(/;\s*$/, "")).packs || {}; } catch { return {}; }
  }
  const fileText = (packs) => PREFIX + JSON.stringify({ app: "offline-language-tutor", v: 1, saved: new Date().toISOString(), packs }) + ";\n";

  async function writeFile(pick = false) {
    if (!canWrite()) return { ok: false, msg: "이 브라우저는 파일에 직접 저장할 수 없습니다. 「수정본」 탭에서 notes.js 내려받기를 하세요." };
    try {
      const dir = await packsDir(pick);
      const fh = await dir.getFileHandle(FILE, { create: true });
      const disk = parse(await (await fh.getFile()).text());
      const packs = prune(mergeInto(mergeInto(clone(disk), fileData()), LT.store.get("notesHome", {})));
      const w = await fh.createWritable();
      await w.write(fileText(packs));
      await w.close();
      window.__LT_NOTES = { packs };
      LT.store.set("notesSaved", Date.now());
      return { ok: true, msg: "packs\\notes.js 에 저장했습니다." };
    } catch (e) {
      if (e && e.name === "AbortError") return { ok: false, msg: "폴더를 고르지 않아 이 PC 에만 임시로 저장했습니다." };
      return { ok: false, msg: `파일 저장 실패 (이 PC 에는 임시로 저장됨): ${e.message || e}` };
    }
  }

  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([fileText(all("home"))], { type: "text/javascript" }));
    a.download = FILE;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // 집 PC 에서 쓴 것 중 아직 파일에 들어가지 않은 것이 있나
  function pending() {
    const f = fileData(), mirror = LT.store.get("notesHome", {});
    let n = 0;
    for (const [pid, m] of Object.entries(mirror)) for (const [k, r] of Object.entries(m)) {
      const cur = f[pid] && f[pid][k];
      if ((r.note || cur) && (!cur || cur.note !== r.note)) n++;
    }
    return n;
  }

  // ---------------------------------------------------------------- 학습팩 지우기 (집 PC: packs 폴더에서 직접)
  async function removePack(id) {
    if (!canWrite()) return { ok: false, msg: "이 브라우저는 폴더를 고칠 수 없습니다. 집 PC 의 delete-pack.bat 을 쓰세요." };
    try {
      const dir = await packsDir(false);
      await dir.removeEntry(id, { recursive: true }).catch((e) => { if (e.name !== "NotFoundError") throw e; });
      const list = (window.__LT_PACK_INDEX || []).filter((p) => p.id !== id);
      const fh = await dir.getFileHandle("index.js", { create: true });
      const w = await fh.createWritable();
      await w.write("window.__LT_PACK_INDEX=" + JSON.stringify(list) + ";\n");
      await w.close();
      window.__LT_PACK_INDEX = list;
      return { ok: true, msg: "학습팩을 지웠습니다. (작업 자료는 D:\\LanguageTutor\\work 에 남아 있어 다시 만들 수 있습니다)" };
    } catch (e) {
      if (e && e.name === "AbortError") return { ok: false, msg: "폴더를 고르지 않아 지우지 않았습니다." };
      return { ok: false, msg: `지우지 못했습니다: ${e.message || e}` };
    }
  }

  LT.notes = { home, all, forPack, resolve, save, writeFile, download, canWrite, pending, similar, removePack };
})(window.LT);
