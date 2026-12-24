// 원문 학습팩·원문 상자 확인:  node scripts/text-pack-test.mjs <학습팩ID> [출력폴더]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launch, sleep } from "./lib/cdp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PID = process.argv[2];
const OUT = path.resolve(process.argv[3] || path.join(os.tmpdir(), "lt-text"));
fs.mkdirSync(OUT, { recursive: true });
const ok = (c, m) => { console.log((c ? "OK   " : "FAIL ") + m); if (!c) process.exitCode = 1; };
const page = await launch();
try {
  await page.goto(pathToFileURL(path.join(ROOT, "viewer", "index.html")).href);
  await page.waitFor("!!window.LT");
  await page.eval("localStorage.clear(); localStorage.setItem('lt.settings', JSON.stringify({view:'library'})); location.reload(); true");
  await sleep(500);
  await page.waitFor("document.readyState === 'complete' && !!window.LT && !!LT.notes");
  const card = await page.eval(`document.querySelector('[data-pack="${PID}"]')?.innerText || ''`);
  ok(card.includes("원문"), "학습팩 목록에 ‘원문’ 표시: " + card.replace(/\n/g, " "));
  await page.eval(`document.querySelector('[data-pack="${PID}"]').click(); true`);
  await page.waitFor(`document.querySelectorAll('.sent').length > 0 && document.querySelector('#loading').hidden`);
  const r = await page.eval(`(() => ({
    boxes: document.querySelectorAll('.orig').length,
    spans: document.querySelectorAll('.orig .os').length,
    sents: document.querySelectorAll('.sent').length,
    first: document.querySelector('#sentences').firstElementChild.className,
    origText: document.querySelector('.orig-body').innerText.replace(/\\s/g,'').slice(0,40),
    info: document.querySelector('#pack-info').textContent,
  }))()`);
  console.log(JSON.stringify(r));
  ok(r.boxes === 1 && r.spans === r.sents && r.first.includes("orig"), "맨 위에 원문 상자 1개, 그 아래 문장 " + r.sents + "개");
  await page.shot(path.join(OUT, "text-pack.png"));
  await page.eval(`document.querySelectorAll('.orig .os')[3].click(); true`);
  await sleep(700);
  ok(await page.eval(`document.querySelector('.sent[data-s="3"]').classList.contains('flash')`), "원문의 4번째 문장을 누르면 아래 4번 문장으로 이동");
  await page.eval(`document.querySelector('.orig-toggle').click(); true`);
  ok(await page.eval(`document.querySelector('.orig').classList.contains('closed') && JSON.parse(localStorage.getItem('lt.settings')).origOpen === false`), "접기 → 접힘 상태 저장");
  await page.eval(`document.querySelector('.orig-toggle').click(); true`);
  // 붙여 넣은 본문(학습팩 없이)에도 원문 상자
  await page.eval(`document.querySelector('#btn-close-pack').click(); true`);
  await sleep(300);
  await page.eval(`document.querySelector('#input').value = '今日は晴れです。明日は雨でしょう。'; document.querySelector('#btn-analyze').click(); true`);
  await page.waitFor(`document.querySelectorAll('.sent').length === 2 && document.querySelector('#loading').hidden`);
  ok(await page.eval(`document.querySelectorAll('.orig .os').length === 2`), "붙여 넣은 본문에도 원문 상자");
  // 사진 학습팩: 쪽마다 원문 상자
  const photo = await page.eval(`(window.__LT_PACK_INDEX||[]).find(p => p.kind !== 'text' && p.lang === 'ja' && p.pages > 0)?.id || ''`);
  if (photo) {
    await page.eval(`document.querySelector('[data-view=library]').click(); document.querySelector('[data-pack="${photo}"]').click(); true`);
    await page.waitFor(`document.querySelectorAll('.sent').length > 0 && document.querySelector('#loading').hidden`);
    const pr = await page.eval(`({ boxes: document.querySelectorAll('.orig').length, heads: document.querySelectorAll('.page-head').length, spans: document.querySelectorAll('.orig .os').length, sents: document.querySelectorAll('.sent').length })`);
    ok(pr.boxes === pr.heads && pr.spans === pr.sents, "사진 학습팩: 쪽마다 원문 상자 " + JSON.stringify(pr));
    await page.shot(path.join(OUT, "photo-pack.png"));
  }
  const errs = page.consoleLines;
  ok(!errs.length, "콘솔 오류 없음 " + errs.join(" | "));
} finally {
  await page.close();
}
