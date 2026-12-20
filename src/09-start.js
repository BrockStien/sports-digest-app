// Start-up: timers, notification links, boot.
// Part of app.js: edit here, then run `node build.mjs` (see README).
  // ---------------------------------------------------------------- start
  setInterval(() => {
    if (document.visibilityState !== "visible" || !state.sub) return;
    if (state.tab === "today" && state.day === 0) loadDay(0);   // live scores
    if (state.tab !== "chat" && state.chat.ok) loadGroups();       // unread dot on the Chat tab
  }, 60e3);
  // Tapping a notification opens .../#games, possibly in an already-open app.
  window.addEventListener("hashchange", () => {
    const j = location.hash.match(/^#join=([0-9a-fA-F]{6,32})$/);
    const c = location.hash.match(/^#chat\/([0-9a-f-]{36})(?:\/([a-z0-9]{2,8}:\d+|general|pickem)(?:\/([a-z]{3,5}))?)?$/);
    if (j || c) {
      history.replaceState(null, "", location.pathname + location.search);
      if (!state.sub) { if (j) store.set("pendingJoin", j[1]); return; }
      if (j) handleJoin(j[1].toLowerCase());
      else { if (c[2] === "pickem") state.pk = { groupId: c[1], view: "picks", setup: false, contest: c[3] }; openGroup(c[1], c[2] || null); }
      return;
    }
    const gm = (location.hash.match(/^#game\/([a-z]{2,6}:\d{1,14})$/) || [])[1];
    if (gm) {
      history.replaceState(null, "", location.pathname + location.search);
      if (state.sub) openGame(gm);
      return;
    }
    if (location.hash === "#admin") {
      history.replaceState(null, "", location.pathname + location.search);
      if (state.sub) { state.wantAdmin = true; checkAdmin(); }
      return;
    }
    if (location.hash !== "#games") return;
    history.replaceState(null, "", location.pathname + location.search);
    if (!state.sub) return;
    state.tab = "today"; state.day = 0; store.set("tab", "today"); renderApp(); window.scrollTo(0, 0);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !state.sub) return;
    keepPhoneOn();   // the phone may have dropped its alerts while the app was in the background
    if (state.tab === "today" && isStale(state.day)) loadDay(state.day);
    if (state.tab === "news" && state.news && Date.now() - state.news.at > 10 * 60e3) loadNews();
  });
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  boot();
