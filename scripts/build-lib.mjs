// kuromoji + pinyin-pro 를 브라우저용 단일 파일로 묶는다 → viewer/lib/lt-lib.js
import * as esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const offlineLoader = {
  name: "offline-loader",
  setup(b) {
    // kuromoji 의 Node/Browser 로더를 내장 데이터 로더로 교체
    b.onResolve({ filter: /\/loader\/(Node|Browser)DictionaryLoader$/ }, () => ({
      path: path.join(ROOT, "src", "lib", "DataDictionaryLoader.js"),
    }));
    // DictionaryLoader 는 path.join(dic_path, file) 만 쓴다
    b.onResolve({ filter: /^path$/ }, () => ({ path: "path", namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      contents: "module.exports={join:function(){return Array.prototype.slice.call(arguments).filter(Boolean).join('/')}};",
      loader: "js",
    }));
  },
};

await esbuild.build({
  entryPoints: [path.join(ROOT, "src", "lib", "entry.js")],
  outfile: path.join(ROOT, "viewer", "lib", "lt-lib.js"),
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: ["chrome80"],
  plugins: [offlineLoader],
  legalComments: "eof",
});
console.log("viewer/lib/lt-lib.js built");
