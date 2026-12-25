import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url));
const sw = read("sw.js").toString();
const files = [...sw.match(/const FILES = \[([\s\S]*?)\]/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((f) => f !== "./");

test("38: 全配信ファイルが一覧にある", () => {
  const actual = ["index.html", "manifest.webmanifest",
    ...["css", "js", "icons"].flatMap((d) => readdirSync(new URL(`../${d}/`, import.meta.url)).map((f) => `${d}/${f}`))];
  assert.deepEqual([...files].sort(), actual.sort());
});

test("38: CACHE名が配信ファイル内容のハッシュと一致する", () => {
  const hash = createHash("sha256");
  for (const f of files) hash.update(`${f}\0`).update(read(f)).update("\0");
  const want = `deadline-widgets-${hash.digest("hex").slice(0, 12)}`;
  const got = sw.match(/const CACHE = "([^"]*)"/)?.[1];
  assert.equal(got, want, `sw.js の CACHE を "${want}" に更新してください`);
});

test("38: skipWaitingせず、取得時にキャッシュを書き換えない", () => {
  assert.doesNotMatch(sw, /skipWaiting|\.put\(/);
  assert.match(sw, /cache: "reload"/);
});
