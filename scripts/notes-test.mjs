// 학습자 수정란·수정본 탭 확인:  node scripts/notes-test.mjs [출력폴더]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launch, sleep } from "./lib/cdp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), "lt-notes"));
fs.mkdirSync(OUT, { recursive: true });
const page = await launch();
const ok = (c, m) => { console.log((c ? "OK   " : "FAIL ") + m); if (!c) process.exitCode = 1; };
try {
  await page.goto(pathToFileURL(path.join(ROOT, "viewer", "index.html")).href);
  await page.waitFor("!!window.LT");
  await page.eval("localStorage.clear(); localStorage.setItem('lt.settings', JSON.stringify({view:'library'})); location.reload(); true");
  await sleep(500);
  await page.waitFor("document.readyState === 'complete' && !!window.LT && !!LT.notes");
  const pid = await page.eval("(window.__LT_PACK_INDEX||[]).find(p=>p.lang==='ja')?.id || ''");
  if (!pid) { console.log("일본어 학습팩이 없어 건너뜀"); process.exit(0); }
  const open = async () => {
    await page.eval(`document.querySelector('[data-view=library]').click(); document.querySelector('[data-pack="${pid}"]').click(); true`);
    await page.waitFor(`document.querySelectorAll('.sent .btn-note').length > 0 && document.querySelector('#loading').hidden`);
  };
  await open();

  // 1) 사무실 모드: 2번 문장에 메모
  await page.eval(`document.querySelector('.sent[data-s="1"] .btn-note').click(); true`);
  await page.eval(`(() => { const ln = document.querySelector('.sent[data-s="1"] .learner'); ln.querySelector('.ln-in').value = '中国残留孤児 ちゅうごくざんりゅうこじ\\n두 번째 줄'; ln.querySelector('.ln-save').click(); })()`);
  await sleep(300);
  const local = await page.eval(`document.querySelector('.sent[data-s="1"] .lnote.local')?.innerText || ''`);
  ok(local.includes("사무실 추가") && local.includes("두 번째 줄"), "사무실 추가 메모가 문장 아래 보임: " + JSON.stringify(local));
  ok(await page.eval(`document.querySelector('.sent[data-s="1"] .btn-note').classList.contains('has') && !document.querySelector('.sent[data-s="0"] .btn-note').classList.contains('has')`), "그 문장만 📝 표시 (문장마다 분리)");
  ok((await page.eval(`document.querySelector('#notes-count').textContent`)) === "(1)", "수정본 탭 개수 (1)");

  // 2) 집 수정(파일 notes.js 에서 온 것) — 문장 글자가 조금 바뀐 경우와 못 찾는 경우
  const s3 = await page.eval(`window.__LT_PACK["${pid}"].sentences[2]`);
  await page.eval(`window.__LT_NOTES = { packs: { "${pid}": {
     "x": { sid: ${JSON.stringify(s3.id)}, text: ${JSON.stringify(s3.text.slice(0, -3) + "XYZ")}, note: "GPT: 집에서 적은 발음", t: 1 },
     "y": { sid: "s9999", text: "存在しない文です。全然違う。", note: "주인 없는 메모", t: 1 } } } }; true`);
  await page.eval(`document.querySelector('#btn-close-pack').click(); true`);
  await open();
  const home = await page.eval(`document.querySelector('.sent[data-s="2"] .lnote.home')?.innerText || ''`);
  ok(home.includes("집 수정") && home.includes("GPT"), "글자가 조금 바뀐 문장에도 집 수정이 붙음: " + JSON.stringify(home));
  ok(await page.eval(`!document.querySelector('.sent[data-s="2"] .ln-in').value`), "사무실에서는 집 수정이 편집 칸에 안 들어감 (보기 전용)");
  await page.shot(path.join(OUT, "read-notes.png"));

  // 3) 수정본 탭
  await page.eval(`document.querySelector('[data-view=notes]').click(); true`);
  await page.waitFor(`document.querySelectorAll('.note-card').length > 0`);
  const cards = await page.eval(`[...document.querySelectorAll('.note-card')].map(c => c.innerText.replace(/\\n+/g,' / ').slice(0,90))`);
  console.log(cards.join("\n"));
  ok(cards.length === 3 && cards.some((c) => c.includes("문장을 찾지 못함")), "수정본: 카드 3개 (메모 2 + 주인 없는 1)");
  ok(await page.eval(`!document.querySelector('#office-hint').hidden && document.querySelector('#home-tools').hidden`), "사무실 모드 안내 표시");
  await page.shot(path.join(OUT, "notes-tab.png"));
  await page.eval(`document.querySelector('.nc-go[data-i="1"]').click(); true`);
  await sleep(500);
  ok(await page.eval(`!document.querySelector('#view-read').hidden && !document.querySelector('.sent[data-s="1"] .ln-edit').hidden`), "읽기에서 보기 → 그 문장으로 이동, 편집 칸 열림");

  // 4) 집 PC 모드 켜기: 편집 칸은 집 수정, 파일 저장 기능 확인
  await page.eval(`document.querySelector('[data-view=notes]').click(); true`);
  await sleep(200);
  await page.eval(`(() => { const c = document.querySelector('#opt-homepc'); c.checked = true; c.dispatchEvent(new Event('change')); })()`);
  await sleep(300);
  ok(await page.eval(`!document.querySelector('#home-tools').hidden`), "집 PC 모드: 저장 도구 표시 · " + (await page.eval(`document.querySelector('#notes-status').textContent`)));
  ok(await page.eval(`LT.notes.canWrite()`), "이 브라우저는 file:// 에서 폴더 저장 기능 사용 가능");
  await page.eval(`document.querySelector('[data-view=read]').click(); true`);
  await sleep(200);
  ok((await page.eval(`document.querySelector('.sent[data-s="2"] .ln-in').value`)).includes("GPT"), "집 PC 모드: 집 수정이 편집 칸에 들어감");
  ok((await page.eval(`document.querySelector('.sent[data-s="1"] .lnote.local')?.innerText || ''`)).includes("이 PC 메모"), "집 PC 의 브라우저 메모는 ‘이 PC 메모’로 표시");

  // 5) 지우기
  await page.eval(`(() => { const c = document.querySelector('#opt-homepc'); c.checked = false; c.dispatchEvent(new Event('change')); })()`);
  await page.eval(`document.querySelector('[data-view=read]').click(); true`);
  await sleep(200);
  await page.eval(`document.querySelector('.sent[data-s="1"] .btn-note').click(); document.querySelector('.sent[data-s="1"] .ln-del').click(); true`);
  await sleep(300);
  ok(await page.eval(`!document.querySelector('.sent[data-s="1"] .lnote.local')`), "지우기 → 그 문장 메모만 사라짐");

  const errs = page.consoleLines.filter((l) => !/notes\.js|ERR_FILE_NOT_FOUND/.test(l));
  ok(!errs.length, "콘솔 오류 없음 " + errs.join(" | "));
} finally {
  await page.close();
}
