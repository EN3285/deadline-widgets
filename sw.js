// 版ごとのキャッシュ優先。CACHE名と内容ハッシュは `node tests/stamp.js` で作る(node --testが一致を検査)
const PREFIX = "deadline-widgets-";
const CACHE = "deadline-widgets-7afd003bac1f";
const HASHES = {
  "index.html": "4e89bb13ca1c63767b770986c8fc91710bfd96715068596fc2fdf2920efa566f",
  "css/app.css": "f664af61f46eb6e34ba9836416ef8af0fdeb4d89db1730077c3716d1298f0735",
  "js/app.js": "b428076f3618255f12fe6df5fd205a5e2990cb85dc99f631ada22b57d79a4e34",
  "js/holidays.js": "5586314f1832ee1ac91b94876d2a58818b9fd6952c63fdc4f0f81bd54146db3c",
  "js/logic.js": "325999ca2474b4327656d96a36f26f509b61f952119238af64362bd76eb4482a",
  "js/store.js": "c4e47d5ad3e9e75cdc1a900cf2e800524b9b926818a2b5c052b656ad3a766a67",
  "manifest.webmanifest": "adacca4b3937aa23c8190fd016ff980252f07b88c084f033156de930f2521eae",
  "icons/icon-180.png": "82588b01645312913e185cce5818399a190e0849b135da2e5bdc72bd09cb4a34",
  "icons/icon-192.png": "31df0c52b9a838340ff7748d24a025b90b4f3fa0dd19fea70f66ef8651d93725",
  "icons/icon-512.png": "cda400997bcb7dd32a9bf6a8effa2449c74277af2702c829e2fd6a607fde2e7b",
};
const FILES = ["./", ...Object.keys(HASHES)];

// 取得した内容が版のものか照合する。テキストは CRLF を LF にそろえる(tests/stamp.js と同じ規則)
async function fetchVerified(file) {
  const res = await fetch(new Request(file, { cache: "reload" }));
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  const name = file === "./" ? "index.html" : file;
  let body = new Uint8Array(await res.clone().arrayBuffer());
  if (!name.endsWith(".png")) body = body.filter((byte, i) => !(byte === 13 && body[i + 1] === 10));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", body));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (hex !== HASHES[name]) throw new Error(`${file}: 内容が版と一致しません`);
  return [file, res];
}

// 全ファイルが取れて内容も一致した時だけ新しい版になる(1つでも失敗すれば旧版のまま)
self.addEventListener("install", (event) => {
  event.waitUntil(Promise.all(FILES.map(fetchVerified)).then(async (entries) => {
    const cache = await caches.open(CACHE);
    await Promise.all(entries.map(([file, res]) => cache.put(file, res)));
  }));
});

// 新版はアプリを閉じて開き直した時に有効になる
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith(caches.match(request.url, { ignoreSearch: true, cacheName: CACHE })
    .then((hit) => hit || fetch(request)));
});
