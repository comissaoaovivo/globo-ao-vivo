// Globo ao Vivo: recebe as notificações push e abre o painel ao tocar nelas.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch (err) { m = { corpo: e.data ? e.data.text() : "" }; }
  if (typeof m.hoje === "number" && self.navigator.setAppBadge) self.navigator.setAppBadge(m.hoje).catch(() => {}); // número no ícone
  e.waitUntil(self.registration.showNotification(m.titulo || "Clique em Comprar", {
    body: m.corpo || "Abra o painel para ver no globo.",
    icon: "/icone-192.png",
    badge: "/icone-192.png",
    tag: m.tag || "globo",
    renotify: true,
    data: { url: m.url || "/painel/" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const url = (e.notification.data && e.notification.data.url) || "/painel/";
    for (const c of abertas) if (c.url.includes("/painel")) { if (url.includes("#") && c.navigate) await c.navigate(url); return c.focus(); }
    return self.clients.openWindow(url);
  })());
});
