// 검수 화면 테스트: 서버(python -m builder review <id> --no-browser --port 8765)가 떠 있어야 한다.
//   node scripts/review-test.mjs <출력폴더> [port]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch, sleep } from "./lib/cdp.mjs";

const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), "lt-review"));
const PORT = process.argv[3] || 8765;
fs.mkdirSync(OUT, { recursive: true });
const page = await launch({ port: 9334, width: 1500, height: 950 });
try {
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.waitFor("document.querySelectorAll('.row').length > 0 && document.querySelectorAll('#preview li').length > 0");
  console.log("rows:", await page.eval("document.querySelectorAll('.row:not(.hide)').length"),
    "hidden:", await page.eval("document.querySelector('#hidden-count').textContent"));
  console.log("preview p1:", await page.eval("[...document.querySelectorAll('#preview li')].map(li=>li.textContent)"));

  // 1) 제목 줄 고치기: OCR 이 빠뜨린 전각 공백 넣기
  await page.eval(`(() => { const i = document.querySelector('.row.title input.text'); i.focus();
      i.value = i.value.replace(/^(第.課)/, '$1　'); i.dispatchEvent(new Event('input', {bubbles:true})); return i.value; })()`);
  // 2) 둘째 본문 문단의 ¶ 끄기 → 앞 문단과 합쳐짐
  await page.eval(`document.querySelectorAll('.row:not(.hide):not(.title) .br.on')[1].click(); true`);
  await sleep(900);
  console.log("preview after edit:", await page.eval("[...document.querySelectorAll('#preview li')].map(li=>li.className+'|'+li.textContent.slice(0,20))"));
  // 3) 글상자 클릭 → 줄 선택
  await page.eval(`document.querySelectorAll('#overlay polygon:not(.off)')[3].dispatchEvent(new MouseEvent('click', {bubbles:true})); true`);
  await sleep(300);
  console.log("selected:", await page.eval("document.querySelector('.row.sel input.text')?.value"));
  await page.shot(path.join(OUT, "review-p1.png"));
  // 4) 2쪽, 제외 줄 보기
  await page.eval(`document.querySelector('#pages button[data-n="2"]').click(); true`);
  await sleep(800);
  await page.eval(`document.querySelector('#show-hidden').click(); true`);
  await sleep(300);
  await page.shot(path.join(OUT, "review-p2.png"));
  // 2쪽 ¶ 를 다시 켜서 원상복구는 하지 않음 (1쪽만 바꿈) → 학습팩 만들기
  await page.eval(`document.querySelector('#btn-pack').click(); true`);
  await page.waitFor("document.querySelector('#msg').textContent.includes('만들었습니다') || document.querySelector('#msg').classList.contains('err')");
  console.log("pack:", await page.eval("document.querySelector('#msg').textContent"));
  console.log("console:", page.consoleLines.length ? page.consoleLines : "(없음)");
} catch (e) {
  console.error("FAIL", e);
  console.log("console:", page.consoleLines);
  process.exitCode = 1;
} finally {
  await page.close();
}
