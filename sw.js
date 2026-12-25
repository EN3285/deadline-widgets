// 版ごとのキャッシュ優先。CACHE名は配信ファイルの内容から決まる(node --testが一致を検査)
const PREFIX = "deadline-widgets-";
const CACHE = "deadline-widgets-0c72ebc9f794";
const FILES = [
  "./", "index.html", "css/app.css",
  "js/app.js", "js/logic.js", "js/holidays.js", "js/store.js",
  "manifest.webmanifest", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png",
];

// 全ファイルが取れた時だけ新しい版になる(1つでも失敗すれば旧版のまま)
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))));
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
