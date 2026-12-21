// 헤드리스 Chrome 으로 viewer/index.html 을 file:// 로 열어 일본어·중국어 예문을 분석하고 화면을 캡처한다.
//   node scripts/smoke-test.mjs [출력폴더]
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), "lt-smoke"));
fs.mkdirSync(OUT, { recursive: true });
const CHROME = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe"].find(fs.existsSync);
const PORT = 9333;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "lt-chrome-"));

const chrome = spawn(CHROME, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--disable-extensions", "--window-size=1500,1000", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0;
const pending = new Map();
const consoleLines = [];
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
}
async function evaluate(expr) {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
async function waitFor(expr, ms = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await evaluate(expr)) return Date.now() - t0; await sleep(200); }
  throw new Error("timeout: " + expr);
}
async function shot(name) {
  const r = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, "base64"));
}

try {
  let targets;
  for (let i = 0; i < 50; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch { await sleep(200); }
  }
  const page = targets.find((t) => t.type === "page");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id).resolve(msg.result || msg); pending.delete(msg.id); }
    if (msg.method === "Runtime.consoleAPICalled") consoleLines.push(msg.params.type + ": " + msg.params.args.map((a) => a.value ?? a.description).join(" "));
    if (msg.method === "Runtime.exceptionThrown") consoleLines.push("EXCEPTION: " + JSON.stringify(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
  };
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1500, height: 1000, deviceScaleFactor: 1, mobile: false });
  const url = pathToFileURL(path.join(ROOT, "viewer", "index.html")).href;
  await send("Page.navigate", { url });
  await waitFor("document.readyState === 'complete' && !!window.LT");
  await evaluate("localStorage.clear(); true");

  for (const lang of ["ja", "zh"]) {
    await evaluate(`document.querySelector('#lang-switch [data-lang=${lang}]').click(); true`);
    await sleep(300);
    await evaluate(`document.querySelector('#btn-sample').click(); true`);
    const ms = await waitFor(`document.querySelectorAll('.sent').length > 0 && document.querySelector('#loading').hidden`);
    const summary = await evaluate(`(() => {
      const sents = [...document.querySelectorAll('.sent .line')].map(l => l.innerText.replace(/\\n+/g,' ').slice(0, 200));
      const roles = [...document.querySelectorAll('.chunk .role-label')].map(x => x.textContent);
      const ruby = [...document.querySelectorAll('.sent .line ruby')].slice(0, 12).map(r => r.firstChild.textContent + '(' + r.querySelector('rt').textContent + ')');
      return { count: sents.length, ruby, roles: roles.slice(0, 14), notes: [...document.querySelectorAll('.btn-notes')].map(b => b.textContent) };
    })()`);
    console.log(`\n[${lang}] 분석 ${ms}ms`, JSON.stringify(summary, null, 1));
    // 두 번째로 한자가 있는 단어 클릭
    await evaluate(`(() => { const t = [...document.querySelectorAll('.tok[data-s]')].filter(x => /[\\u4e00-\\u9fff]/.test(x.textContent))[1]; t.click(); return t.textContent; })()`);
    await sleep(200);
    const detail = await evaluate(`document.querySelector('#detail').innerText.slice(0, 900)`);
    console.log(`[${lang}] 단어 상세:\n` + detail);
    await evaluate(`document.querySelector('.btn-notes')?.click(); document.querySelector('.btn-add')?.click(); true`);
    await sleep(200);
    await shot(`read-${lang}.png`);
  }
  // 복습 화면
  await evaluate(`document.querySelector('[data-view=quiz]').click(); true`);
  await sleep(200);
  await evaluate(`document.querySelector('#btn-reveal')?.click(); true`);
  await sleep(200);
  console.log("\n[quiz]", await evaluate(`document.querySelector('#quiz').innerText.replace(/\\n+/g,' | ')`));
  await shot("quiz.png");
  console.log("\nconsole:", consoleLines.length ? consoleLines : "(없음)");
  console.log("screenshots:", OUT);
} catch (e) {
  console.error("FAIL", e);
  console.log("console:", consoleLines);
  process.exitCode = 1;
} finally {
  ws?.close();
  chrome.kill();
  await sleep(500);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
}
