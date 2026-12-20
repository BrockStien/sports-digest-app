// Lets the app open instantly, work as an installed app, and show notifications.
// Bump VERSION whenever you change app files so phones pick up the update.
const VERSION = "sd-v112";
const SHELL = [
  "./", "index.html", "style.css", "app.js", "config.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png",
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  const url = new URL(req.url);
  // Only handle this app's own files. Scores, sign-in and the database always go to the network.
  if (req.method !== "GET" || url.origin !== self.location.origin) return;

  // Network first (so updates show up right away), falling back to the saved copy when offline.
  // "no-cache" = always check GitHub for a newer copy (skips the browser's 10-minute cache).
  event.respondWith(
    fetch(req.url, { cache: "no-cache", credentials: "same-origin" })
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then(hit => hit || caches.match("index.html")))
  );
});

// ---- Notifications from the game watcher
// The app's public settings (Supabase address and public key), for delivery receipts.
self.window = self;
try { importScripts("config.js"); } catch (e) { /* receipts just won't be sent */ }

// After an alert is on screen, tell the server this phone really showed it (a delivery receipt).
// The phone's own sign-up address is the proof; nothing else about the phone or person is sent.
async function sendReceipt() {
  try {
    const cfg = self.APP_CONFIG || {};
    const sub = await self.registration.pushManager.getSubscription();
    if (!sub || !cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) return;
    await fetch(cfg.SUPABASE_URL + "/rest/v1/rpc/push_shown", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: cfg.SUPABASE_ANON_KEY, Authorization: "Bearer " + cfg.SUPABASE_ANON_KEY },
      body: JSON.stringify({ ep: sub.endpoint }),
    });
  } catch (e) { /* offline: the next alert's receipt clears it */ }
}

self.addEventListener("push", event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { body: event.data ? event.data.text() : "" }; }
  event.waitUntil(self.registration.showNotification(d.title || "Sports Digest", {
    body: d.body || "",
    tag: d.tag || undefined,          // a newer score update replaces the older one
    renotify: !!d.tag,
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    data: { url: d.url || "./#games" },
  }).then(sendReceipt));               // the alert is showing first; the receipt never delays it
});

// Tapping a notification opens the app (or brings it forward) on the Games tab.
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "./#games", self.location.href).href;
  // A link outside the app (e.g. a team shop after a title) opens in the browser; it never replaces the app.
  if (new URL(url).origin !== self.location.origin) { event.waitUntil(self.clients.openWindow(url)); return; }
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === self.location.origin) {
        try { await w.navigate(url); } catch (e) { /* some browsers don't allow navigate; focusing is enough */ }
        return w.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});
