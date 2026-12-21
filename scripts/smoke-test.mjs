// 헤드리스 Chrome 으로 viewer/index.html 을 file:// 로 열어 확인한다.
//   node scripts/smoke-test.mjs [출력폴더]
// 1) 일본어·중국어 예문 분석, 단어 상세, 단어장, 복습   2) 학습팩(viewer/packs)이 있으면 열어 보기
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launch, sleep } from "./lib/cdp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), "lt-smoke"));
fs.mkdirSync(OUT, { recursive: true });
const shot = (page, name) => page.shot(path.join(OUT, name));

const page = await launch();
try {
  await page.goto(pathToFileURL(path.join(ROOT, "viewer", "index.html")).href);
  await page.waitFor("!!window.LT");
  await page.eval("localStorage.clear(); localStorage.setItem('lt.settings', JSON.stringify({view:'read'})); location.reload(); true");
  await sleep(500);
  await page.waitFor("document.readyState === 'complete' && !!window.LT");

  for (const lang of ["ja", "zh"]) {
    await page.eval(`document.querySelector('[data-view=read]').click(); document.querySelector('#lang-switch [data-lang=${lang}]').click(); true`);
    await sleep(300);
    await page.eval(`document.querySelector('#btn-sample').click(); true`);
    const ms = await page.waitFor(`document.querySelectorAll('.sent').length > 0 && document.querySelector('#loading').hidden`);
    const summary = await page.eval(`(() => ({
      count: document.querySelectorAll('.sent').length,
      ruby: [...document.querySelectorAll('.sent .line ruby')].slice(0, 8).map(r => r.firstChild.textContent + '(' + r.querySelector('rt').textContent + ')'),
      roles: [...document.querySelectorAll('.sent .chunk .role-label')].slice(0, 10).map(x => x.textContent),
      words: [...document.querySelectorAll('.sent .tok')].slice(0, 14).map(x => x.querySelector('ruby,span')?.parentElement.textContent.replace(/[a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü\\s]/g,'')).join('|'),
    }))()`);
    console.log(`\n[${lang}] 분석 ${ms}ms`, JSON.stringify(summary));
    await page.eval(`(() => { const t = [...document.querySelectorAll('.tok[data-s]')].filter(x => /[\\u4e00-\\u9fff]/.test(x.textContent))[1]; t.click(); })()`);
    await sleep(200);
    console.log(`[${lang}] 단어 상세: ` + (await page.eval(`document.querySelector('#detail').innerText.replace(/\\n+/g, ' / ').slice(0, 300)`)));
    await page.eval(`document.querySelector('.btn-notes')?.click(); document.querySelector('.btn-add')?.click(); true`);
    await sleep(200);
    await shot(page, `read-${lang}.png`);
  }

  await page.eval(`document.querySelector('[data-view=quiz]').click(); true`);
  await sleep(200);
  await page.eval(`document.querySelector('#btn-reveal')?.click(); true`);
  console.log("\n[quiz]", await page.eval(`document.querySelector('#quiz').innerText.replace(/\\n+/g,' | ')`));

  // 학습팩
  const packs = await page.eval("(window.__LT_PACK_INDEX || []).length");
  console.log(`\n[packs] ${packs}개`);
  if (packs) {
    await page.eval(`document.querySelector('[data-view=library]').click(); true`);
    await sleep(200);
    console.log("[library]", await page.eval(`[...document.querySelectorAll('.pack-card')].map(c => c.innerText.replace(/\\n+/g,' ')).join(' || ')`));
    await shot(page, "library.png");
    for (let i = 0; i < packs; i++) {
      await page.eval(`document.querySelector('[data-view=library]').click(); document.querySelectorAll('.pack-card')[${i}].click(); true`);
      await page.waitFor(`document.querySelectorAll('.sent').length > 0 && document.querySelector('#loading').hidden && !document.querySelector('#pack-bar').hidden`);
      const info = await page.eval(`(() => ({
        title: document.querySelector('#pack-title').textContent, info: document.querySelector('#pack-info').textContent,
        lang: document.querySelector('#lang-switch .on').dataset.lang,
        pages: [...document.querySelectorAll('.page-head')].map(h => h.textContent.trim()),
        ko: document.querySelectorAll('.ko-line').length, patterns: document.querySelectorAll('.pat').length,
        first: document.querySelector('.sent .line').innerText.replace(/\\n/g,'').slice(0, 40),
      }))()`);
      console.log("[pack]", JSON.stringify(info));
      await page.eval(`document.querySelector('[data-photo]').click(); true`);
      await page.waitFor(`(() => { const i = document.querySelector('.page-photo:not([hidden]) img'); return i && i.complete && i.naturalWidth > 0; })()`, 10000);
      await shot(page, `pack-${info.lang}.png`);
    }
  }
  console.log("\nconsole:", page.consoleLines.length ? page.consoleLines : "(없음)");
  console.log("screenshots:", OUT);
} catch (e) {
  console.error("FAIL", e);
  console.log("console:", page.consoleLines);
  process.exitCode = 1;
} finally {
  await page.close();
}
