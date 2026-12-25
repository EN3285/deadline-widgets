const PREFIX = "deadline-widgets-";
const CACHE = `${PREFIX}v1`;
const FILES = [
  "./", "index.html", "css/app.css",
  "js/app.js", "js/logic.js", "js/holidays.js", "js/store.js",
  "manifest.webmanifest", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png",
];
const TIMEOUT = 3000;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "no-cache" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// ネットワーク優先。失敗・3秒無応答ならキャッシュ
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;

  const network = fetch(request.url, { cache: "no-cache" }).then(async (res) => {
    if (res.ok && !res.redirected) {
      const copy = res.clone();
      await (await caches.open(CACHE)).put(request.url, copy);
    }
    return res;
  });
  event.waitUntil(network.catch(() => {}));

  const cached = async () => (await caches.match(request.url, { ignoreSearch: true, cacheName: CACHE })) ||
    (request.mode === "navigate" ? caches.match("index.html", { cacheName: CACHE }) : undefined);

  event.respondWith((async () => {
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(resolve, TIMEOUT); });
    try {
      const res = await Promise.race([network, timeout]);
      if (res && res.ok) return res;
      return (await cached()) || res || (await network);
    } catch (error) {
      const hit = await cached();
      if (hit) return hit;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  })());
});
