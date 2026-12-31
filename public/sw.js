// Floorcast service worker:
//   • keeps the app's own files so Floorcast opens with no signal (offline mode)
//   • shows admin alerts (Web Push)
// It only ever touches this site's own files. Database and photo requests go
// straight to Supabase; the app keeps its own offline copy of the list.

const CACHE = "floorcast-app-v1";
const SHELL = ["/", "/index.html", "/app.js", "/app.css", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png", "/favicon.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => undefined))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("floorcast-app-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Network first, so an update shows up as soon as there's signal; the saved copy when there isn't.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname === "/sw.js" || url.pathname === "/version.json") return;
  // The safety manual (/safety/) is its own page, not the app: never cache it as the app shell.
  if (url.pathname === "/safety" || url.pathname.startsWith("/safety/")) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const saved = () => (req.mode === "navigate" ? cache.match("/index.html") : cache.match(req));
      const net = fetch(req).then((res) => {
        if (res.ok) cache.put(req.mode === "navigate" ? "/index.html" : req, res.clone()).catch(() => undefined);
        return res;
      });
      try {
        // Bars but nothing getting through: after 4 seconds open the saved copy. The download still finishes for next time.
        const slow = new Promise((r) => setTimeout(r, 4000)).then(saved);
        return (await Promise.race([net, slow])) || (await net);
      } catch (err) {
        const hit = await saved();
        if (hit) return hit;
        throw err;
      }
    })(),
  );
});

self.addEventListener("push", (event) => {
  let msg = {};
  try {
    msg = event.data ? event.data.json() : {};
  } catch {
    msg = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(msg.title || "Floorcast", {
      body: msg.body || "",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: msg.tag || "floorcast",
      data: { url: msg.url || "/reports" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/reports", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of open) {
        if (new URL(c.url).origin === self.location.origin) {
          await c.focus();
          if ("navigate" in c) await c.navigate(url);
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
