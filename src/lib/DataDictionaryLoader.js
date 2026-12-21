// kuromoji 사전 로더 대체본.
// XHR 대신 viewer/data/kuromoji.js 가 넣어 둔 base64 데이터를 읽는다 (file:// 에서도 동작).
"use strict";
var DictionaryLoader = require("kuromoji/src/loader/DictionaryLoader");

function DataDictionaryLoader(dic_path) {
  DictionaryLoader.apply(this, [dic_path]);
}
DataDictionaryLoader.prototype = Object.create(DictionaryLoader.prototype);

DataDictionaryLoader.prototype.loadArrayBuffer = function (file, callback) {
  var name = String(file).split(/[\\/]/).pop();
  var store = (window.__LT_DATA || {}).kuromoji || {};
  var b64 = store[name];
  if (!b64) return callback(new Error("kuromoji 사전 없음: " + name), null);
  var bin = atob(b64);
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")))
    .arrayBuffer()
    .then(function (buf) { callback(null, buf); }, function (err) { callback(err, null); });
};

module.exports = DataDictionaryLoader;
