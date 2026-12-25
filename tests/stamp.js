// sw.js の内容ハッシュ一覧と CACHE 名を配信ファイルから作る。実行すると sw.js を書き換える。
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const at = (f) => new URL(`../${f}`, import.meta.url);

export const files = () => ["index.html",
  ...["css", "js"].flatMap((d) => readdirSync(at(d)).sort().map((f) => `${d}/${f}`)),
  "manifest.webmanifest", ...readdirSync(at("icons")).sort().map((f) => `icons/${f}`)];

// テキストは CRLF を LF にそろえてから数える(改行変換で不一致にしない)。sw.js と同じ規則
function hashOf(file) {
  let body = readFileSync(at(file));
  if (!file.endsWith(".png")) body = Buffer.from(body.toString("latin1").replace(/\r\n/g, "\n"), "latin1");
  return createHash("sha256").update(body).digest("hex");
}

export function stamp(sw) {
  const hashes = files().map((f) => [f, hashOf(f)]);
  const version = createHash("sha256").update(hashes.flat().join("\n")).digest("hex").slice(0, 12);
  const list = hashes.map(([f, h]) => `  "${f}": "${h}",\n`).join("");
  return sw
    .replace(/const CACHE = "[^"]*"/, `const CACHE = "deadline-widgets-${version}"`)
    .replace(/const HASHES = \{[\s\S]*?\};/, () => `const HASHES = {\n${list}};`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(at("sw.js"), stamp(readFileSync(at("sw.js"), "utf8")));
  console.log("sw.js を更新しました");
}
