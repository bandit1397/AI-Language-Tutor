// 사전 데이터 생성 스크립트 (집 PC, 인터넷 필요)
// 원본 사전을 내려받아 viewer/data/*.js 로 변환한다.
// 결과 파일은 <script> 로 읽히므로 사무실 PC에서 file:// 로 열어도 동작한다.
//
//   node scripts/build-dicts.mjs
//
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RAW = path.join(ROOT, "dicts", "raw");
const OUT = path.join(ROOT, "viewer", "data");
fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const TAR = fs.existsSync("C:\\Windows\\System32\\tar.exe") ? "C:\\Windows\\System32\\tar.exe" : "tar";

async function download(url, name) {
  const dest = path.join(RAW, name);
  if (fs.existsSync(dest)) return dest;
  console.log("download", url);
  const res = await fetch(url, { headers: { "User-Agent": "offline-language-tutor-build" } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  return dest;
}

function extract(archive, dir) {
  const target = path.join(RAW, dir);
  if (fs.existsSync(target)) return target;
  fs.mkdirSync(target, { recursive: true });
  execFileSync(TAR, ["-xf", archive, "-C", target]);
  return target;
}

function findFile(dir, re) {
  for (const f of fs.readdirSync(dir, { recursive: true })) if (re.test(path.basename(f))) return path.join(dir, f);
  throw new Error(`not found ${re} in ${dir}`);
}

// 브라우저: base64 → gzip 해제(DecompressionStream) → JSON.parse
function writeData(name, obj) {
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(obj)), { level: 9 });
  const js = `(window.__LT_DATA=window.__LT_DATA||{})[${JSON.stringify(name)}]="${gz.toString("base64")}";\n`;
  fs.writeFileSync(path.join(OUT, `${name}.js`), js);
  console.log(`  ${name}.js  ${(js.length / 1048576).toFixed(1)} MB`);
}

const cp = (s) => String.fromCodePoint(parseInt(s.replace(/^U\+/, ""), 16));

// ---------------------------------------------------------------- 1. kuromoji 형태소 사전
function buildKuromoji() {
  const dir = path.join(ROOT, "node_modules", "kuromoji", "dict");
  let js = "(window.__LT_DATA=window.__LT_DATA||{}).kuromoji={";
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".dat.gz")))
    js += `${JSON.stringify(f)}:"${fs.readFileSync(path.join(dir, f)).toString("base64")}",`;
  js += "};\n";
  fs.writeFileSync(path.join(OUT, "kuromoji.js"), js);
  console.log(`  kuromoji.js  ${(js.length / 1048576).toFixed(1)} MB`);
}

// ---------------------------------------------------------------- 2. JMdict / KANJIDIC2
async function latestJmdict() {
  const res = await fetch("https://api.github.com/repos/scriptin/jmdict-simplified/releases/latest", {
    headers: { "User-Agent": "offline-language-tutor-build" },
  });
  const rel = await res.json();
  const pick = (re) => rel.assets.find((a) => re.test(a.name)).browser_download_url;
  return {
    jmdict: pick(/^jmdict-eng-\d.*\.json\.tgz$/),
    kanjidic: pick(/^kanjidic2-en-.*\.json\.tgz$/),
  };
}

function buildJmdict(file) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  // 항목: [표기[], 읽기[], 상용(0/1), 의미[[품사코드[], "뜻; 뜻", 비고]]]
  const words = data.words.map((w) => [
    w.kanji.map((k) => k.text),
    w.kana.map((k) => k.text),
    w.kanji.some((k) => k.common) || w.kana.some((k) => k.common) ? 1 : 0,
    w.sense.map((s) => {
      const note = [...(s.misc || []), ...(s.field || [])].join(",");
      return [s.partOfSpeech, s.gloss.map((g) => g.text).join("; "), note];
    }),
  ]);
  writeData("ja-words", { tags: data.tags, words });
}

function buildKanjidic(file) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const out = {};
  for (const c of data.characters) {
    const rm = c.readingMeaning || { groups: [] };
    const rd = (t) => rm.groups.flatMap((g) => g.readings.filter((r) => r.type === t).map((r) => r.value));
    const mean = rm.groups.flatMap((g) => g.meanings.filter((m) => m.lang === "en").map((m) => m.value));
    // [음독, 훈독, 영어뜻, 획수, 학년, JLPT(구), 빈도순위, 이름읽기]
    out[c.literal] = [
      rd("ja_on"), rd("ja_kun"), mean,
      c.misc.strokeCounts?.[0] ?? 0, c.misc.grade ?? 0, c.misc.jlptLevel ?? 0, c.misc.frequency ?? 0,
      (rm.nanori || []).slice(0, 5),
    ];
  }
  writeData("ja-kanji", out);
  return out;
}

// ---------------------------------------------------------------- 3. CC-CEDICT
function buildCedict(file) {
  const text = zlib.gunzipSync(fs.readFileSync(file)).toString("utf8");
  const words = [];
  for (const line of text.split("\n")) {
    if (!line || line[0] === "#") continue;
    const m = line.match(/^(\S+) (\S+) \[([^\]]*)\] \/(.*)\/\s*$/);
    if (m) words.push([m[1], m[2], m[3], m[4].split("/").join("; ")]);
  }
  writeData("zh-words", words);
  return words;
}

// ---------------------------------------------------------------- 4. 한자 공통 정보 (Unihan + 한국 훈음)
function buildHan(unihanDir, hanjaFile, kanjidic, cedict) {
  const wanted = new Set(Object.keys(kanjidic));
  for (const [t, s] of cedict) for (const ch of t + s) wanted.add(ch);

  const info = {}; // ch -> {fields}
  const get = (ch) => (info[ch] ??= {});
  const readLines = (name, fn) => {
    for (const line of fs.readFileSync(findFile(unihanDir, new RegExp(`^${name}$`)), "utf8").split("\n")) {
      if (!line.startsWith("U+")) continue;
      const [code, key, val] = line.split("\t");
      fn(cp(code), key, val?.trim());
    }
  };
  readLines("Unihan_Readings.txt", (ch, k, v) => {
    if (k === "kHangul" || k === "kDefinition" || k === "kMandarin") get(ch)[k] = v;
  });
  readLines("Unihan_Variants.txt", (ch, k, v) => {
    if (["kTraditionalVariant", "kSimplifiedVariant", "kSemanticVariant", "kZVariant", "kJapaneseOldVariant"].includes(k))
      get(ch)[k] = v.split(" ").map((x) => cp(x.split("<")[0])).filter((x) => x !== ch).join("");
  });
  readLines("Unihan_IRGSources.txt", (ch, k, v) => {
    if (k === "kTotalStrokes") get(ch).strokes = parseInt(v);
    if (k === "kRSUnicode") get(ch).rs = v.split(" ")[0];
  });

  // OCR 교정용: 구자체 → 신자체 (齡 → 齢). 신자체가 상용·인명용 한자이고 구자체는 아닐 때만.
  const shinjitai = {};
  for (const [ch, u] of Object.entries(info)) {
    if (!u.kJapaneseOldVariant || !kanjidic[ch]?.[4]) continue;
    for (const old of u.kJapaneseOldVariant) if (!kanjidic[old]?.[4]) shinjitai[old] = ch;
  }
  const bdir = path.join(ROOT, "builder", "data");
  fs.mkdirSync(bdir, { recursive: true });
  fs.writeFileSync(path.join(bdir, "ja_shinjitai.json"), JSON.stringify(shinjitai, null, 0) + "\n");
  console.log(`  builder/data/ja_shinjitai.json  ${Object.keys(shinjitai).length}자`);

  // 한국어 훈음 (libhangul hanja.txt: "학:學:배울 학")
  const hun = {};
  const koWords = {};
  for (const line of fs.readFileSync(hanjaFile, "utf8").split("\n")) {
    if (!line || line[0] === "#") continue;
    const [ko, han, mean] = line.split(":");
    if (!han) continue;
    if ([...han].length === 1) {
      if (!mean?.trim()) continue;
      // 일부 항목은 훈만 있고 음이 빠져 있다 ("강:強:강할") → "강할 강"
      const m = mean.trim().split(/,\s*/).map((x) => (x.endsWith(ko) ? x : `${x} ${ko}`)).join(", ");
      (hun[han] ??= []).includes(m) || hun[han].push(m);
    } else if (/^[\u3400-\u9fff\uf900-\ufaff]+$/.test(han)) {
      (koWords[han] ??= []).includes(ko) || koWords[han].push(ko);
    }
  }

  const out = {};
  for (const ch of wanted) {
    const u = info[ch] || {};
    // 부수: kRSUnicode "39.5" → 39번 부수 (강희부수 U+2F00 + 38)
    const rad = u.rs ? parseInt(u.rs) : 0;
    // [한국 훈음[], 한국 음, 병음, 영어뜻, 획수, 부수번호, 번체, 간체, 이체자]
    out[ch] = [
      hun[ch] || [],
      (u.kHangul || "").split(" ").map((x) => x.split(":")[0]).filter(Boolean),
      u.kMandarin || "",
      u.kDefinition || "",
      u.strokes || 0,
      rad,
      u.kTraditionalVariant || "",
      u.kSimplifiedVariant || "",
      (u.kJapaneseOldVariant || "") + (u.kSemanticVariant || "") + (u.kZVariant || ""),
    ];
  }
  // 훈음만 있고 wanted 에 없는 정자(繁體)도 이체자 조회를 위해 포함
  for (const ch of Object.keys(hun)) if (!out[ch]) out[ch] = [hun[ch], [], "", "", 0, 0, "", "", ""];
  writeData("han", out);
  writeData("ko-hanjaeo", koWords);
}

// ----------------------------------------------------------------
const urls = await latestJmdict();
const jmTgz = await download(urls.jmdict, "jmdict-eng.json.tgz");
const kdTgz = await download(urls.kanjidic, "kanjidic2-en.json.tgz");
const cedictGz = await download("https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz", "cedict.txt.gz");
const unihanZip = await download("https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip", "Unihan.zip");
const hanjaTxt = await download("https://raw.githubusercontent.com/libhangul/libhangul/main/data/hanja/hanja.txt", "hanja.txt");

console.log("build:");
buildKuromoji();
buildJmdict(findFile(extract(jmTgz, "jmdict"), /^jmdict-eng.*\.json$/));
const kanjidic = buildKanjidic(findFile(extract(kdTgz, "kanjidic"), /^kanjidic2-en.*\.json$/));
const cedict = buildCedict(cedictGz);
buildHan(extract(unihanZip, "unihan"), hanjaTxt, kanjidic, cedict);
console.log("done");
