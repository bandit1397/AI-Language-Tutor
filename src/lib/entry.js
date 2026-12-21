// 브라우저 번들 진입점 → viewer/lib/lt-lib.js (window.LTLib)
import kuromoji from "kuromoji";
import { pinyin } from "pinyin-pro";

window.LTLib = { kuromoji, pinyin };
