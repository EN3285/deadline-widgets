import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { files, stamp } from "./stamp.js";

const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const HINT = "`node tests/stamp.js` を実行してください";

test("38: ハッシュ一覧が全配信ファイルを含む", () => {
  const listed = [...sw.matchAll(/"([^"]+)": "[0-9a-f]{64}"/g)].map((m) => m[1]);
  assert.deepEqual(listed, files(), HINT);
});

test("38: ハッシュ一覧とCACHE名が配信ファイルの内容と一致する", () => {
  assert.equal(sw, stamp(sw), HINT);
});

test("38: skipWaitingせず、取得時にキャッシュを書き換えない", () => {
  assert.doesNotMatch(sw, /skipWaiting/);
  assert.doesNotMatch(sw.slice(sw.indexOf('addEventListener("fetch"')), /\.put\(|\.add(All)?\(/);
  assert.match(sw, /cache: "reload"/);
});
