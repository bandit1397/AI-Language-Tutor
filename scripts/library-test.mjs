// 학습팩 목록: 사무실 숨기기 / 집 PC 삭제(파일 대신 가짜 함수) 확인
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launch, sleep } from "./lib/cdp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ok = (c, m) => { console.log((c ? "OK   " : "FAIL ") + m); if (!c) process.exitCode = 1; };
const page = await launch();
try {
  await page.goto(pathToFileURL(path.join(ROOT, "viewer", "index.html")).href);
  await page.waitFor("!!window.LT");
  await page.eval("localStorage.clear(); localStorage.setItem('lt.settings', JSON.stringify({view:'library'})); location.reload(); true");
  await sleep(500);
  await page.waitFor("document.readyState === 'complete' && !!window.LT && document.querySelectorAll('.pack-card').length > 0");
  const n = await page.eval("document.querySelectorAll('.pack-card').length");
  const id = await page.eval("document.querySelector('.pack-card').dataset.pack");
  ok(await page.eval("!!document.querySelector('.pc-hide') && !document.querySelector('.pc-del')"), "사무실 모드: ‘숨기기’만 있음");
  await page.eval("document.querySelector('.pc-hide').click(); true");
  await sleep(200);
  ok((await page.eval("document.querySelectorAll('.pack-card').length")) === n - 1, "숨기기 → 목록에서 빠짐 · " + (await page.eval("document.querySelector('.lib-msg')?.textContent")));
  await page.eval("document.querySelector('.pc-show-hidden').click(); true");
  await sleep(200);
  await page.eval(`document.querySelector('[data-pack="${id}"] .pc-unhide').click(); true`);
  await sleep(200);
  ok((await page.eval("document.querySelectorAll('.pack-card:not(.is-hidden)').length")) === n, "다시 보이기");
  // 카드 클릭은 그대로 학습팩 열기
  await page.eval(`document.querySelector('[data-pack="${id}"] .t').click(); true`);
  await page.waitFor("document.querySelectorAll('.sent').length > 0 && document.querySelector('#loading').hidden");
  ok(await page.eval("!document.querySelector('#view-read').hidden"), "카드를 누르면 학습팩 열림");
  // 집 PC 모드: 삭제 (실제 파일 대신 가짜)
  await page.eval(`LT.notes.home.on = true; LT.notes.removePack = async (x) => { window.__removed = x; window.__LT_PACK_INDEX = window.__LT_PACK_INDEX.filter(p => p.id !== x); return { ok: true, msg: "지웠습니다(시험)" }; };
    document.querySelector('[data-view=library]').click(); true`);
  await sleep(200);
  ok(await page.eval("!!document.querySelector('.pc-del')"), "집 PC 모드: ‘삭제’ 단추");
  await page.eval(`document.querySelector('[data-pack="${id}"] .pc-del').click(); true`);
  ok(await page.eval(`!document.querySelector('[data-pack="${id}"] .pc-confirm').hidden && !window.__removed`), "삭제 → 확인 단계 (아직 안 지움)");
  await page.eval(`document.querySelector('[data-pack="${id}"] .pc-del-no').click(); true`);
  ok(await page.eval("!window.__removed"), "취소 → 안 지움");
  await page.eval(`document.querySelector('[data-pack="${id}"] .pc-del').click(); document.querySelector('[data-pack="${id}"] .pc-del-yes').click(); true`);
  await sleep(300);
  ok(await page.eval(`window.__removed === "${id}" && !document.querySelector('[data-pack="${id}"]') && document.querySelector('#pack-bar').hidden`), "지우기 → 목록에서 빠지고 열려 있던 학습팩 닫힘");
  ok(!page.consoleLines.length, "콘솔 오류 없음 " + page.consoleLines.join(" | "));
} finally {
  await page.close();
}
