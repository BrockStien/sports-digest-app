// Start-up: timers, notification links, boot.
// Part of app.js: edit here, then run `node build.mjs` (see README).
  // ---------------------------------------------------------------- start
  // Swipe to go back (Dec 24): slide from the left edge of the screen, like other iPhone apps. Works on any
  // screen with a ‹ back button (team, game and player pages, Pick'em, a chat, Settings, Admin): the page
  // follows your finger, and letting go past a third of the screen (or a quick flick) taps ‹ for you.
  // Starts only within EDGE px of the left edge, so Pick'em's left/right week swipe still works everywhere else.
  const EDGE = 28;
  (() => {
    let x0 = 0, y0 = 0, t0 = 0, dx = 0, mode = "off", btn = null;
    const view = () => document.getElementById("view");
    const backBtn = () => [...document.querySelectorAll("#view .btn.back")].find(b => b.offsetParent !== null && !b.disabled) || null;
    const reset = animate => { const v = view(); if (!v) return; v.style.transition = animate ? "transform .2s cubic-bezier(.2,.8,.2,1)" : "none"; v.style.transform = ""; v.style.boxShadow = ""; };
    document.addEventListener("touchstart", e => {
      mode = "off";
      if (e.touches.length !== 1 || e.touches[0].clientX > EDGE) return;
      btn = backBtn();
      if (!btn) return;
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now(); dx = 0; mode = "wait";
    }, { passive: true });
    document.addEventListener("touchmove", e => {
      if (mode === "off") return;
      const t = e.touches[0], mx = t.clientX - x0, my = t.clientY - y0;
      if (mode === "wait") {
        if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
        mode = mx > 0 && Math.abs(mx) > Math.abs(my) * 1.2 ? "back" : "off";
        if (mode === "off") return;
      }
      e.preventDefault();
      dx = Math.max(0, mx);
      const v = view(); if (!v) return;
      v.style.transition = "none";
      v.style.transform = `translateX(${dx}px)`;
      v.style.boxShadow = "-8px 0 24px rgba(0,0,0,.18)";
    }, { passive: false });
    const end = () => {
      const was = mode; mode = "off";
      if (was !== "back") return;
      const fast = dx / Math.max(1, Date.now() - t0) > 0.5;
      if (!(dx > window.innerWidth / 3 || (fast && dx > 50)) || !btn) return reset(true);
      const v = view();
      v.style.transition = "transform .15s ease-in";
      v.style.transform = `translateX(${window.innerWidth}px)`;
      setTimeout(() => { btn.click(); reset(false); window.scrollTo(0, 0); }, 150);
    };
    document.addEventListener("touchend", end);
    document.addEventListener("touchcancel", () => { if (mode === "back") reset(true); mode = "off"; });
  })();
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
