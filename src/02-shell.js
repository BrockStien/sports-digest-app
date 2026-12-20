// Sign-in and the app shell (tabs, header, scrolling behavior).
// Part of app.js: edit here, then run `node build.mjs` (see README).
  // ------------------------------------------------------------------ auth
  async function boot() {
    if (!configured) return renderNotConfigured();
    if (!sb) {
      $app.innerHTML = `<div class="center"><p>Couldn't load the sign-in library. Check your connection and refresh.</p></div>`;
      return;
    }
    const h = location.hash;
    if (/type=recovery/.test(h)) state.recovering = true;
    const linkErr = /error_code=otp_expired|error=access_denied/.test(h)
      ? "That email link has expired or was already used. Sign in, or tap \"Forgot password?\" for a new one." : "";
    if (linkErr) history.replaceState(null, "", location.pathname + location.search);
    // The email's Unsubscribe link: its own small page, no sign-in needed.
    const unsub = (h.match(/^#unsub=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i) || [])[1];
    if (unsub) { history.replaceState(null, "", location.pathname + location.search); return renderUnsub(unsub.toLowerCase()); }
    sb.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") { state.recovering = true; if (session) renderSetPassword(session.user); return; }
      if (event === "SIGNED_OUT") { stopLive(); state.user = null; state.sub = null; state.isAdmin = false; state.admin = { view: "status", data: null, at: 0, loading: false, err: "", filter: "all", q: "" }; state.chat = { ok: null, groups: null, groupId: null, thread: null, threadTitle: "", members: [], channel: null, poll: null, showSettings: false }; renderSignIn(); }
      if (event === "SIGNED_IN" && session && (!state.user || state.user.id !== session.user.id)) loadAccount(session.user);
    });
    const pj = (location.hash.match(/^#join=([0-9a-fA-F]{6,32})$/) || [])[1];
    if (pj) store.set("pendingJoin", pj);
    const inv = (location.hash.match(/^#invite=([0-9a-f]{6,20})$/) || [])[1];
    if (inv) { store.set("pendingInvite", inv); history.replaceState(null, "", location.pathname + location.search); }
    if (store.get("pendingInvite")) await loadInvite();
    const { data } = await sb.auth.getSession();
    if (data && data.session) await loadAccount(data.session.user);
    else renderSignIn(linkErr, state.invite ? "signup" : "signin");
  }
  // Unsubscribe page (from the link at the bottom of every email). The link's private code lets it read and
  // flip just one setting, "Send me email", for that person. It asks first, so mail scanners that open
  // every link can't unsubscribe anyone, and offers Undo afterwards.
  async function renderUnsub(t) {
    const page = (title, text, buttons, note) => {
      $app.innerHTML = `<div class="signin unsub">
        <div class="signin-hero"><img src="icons/icon-512.png?v=2" alt=""><div class="wordmark">Sports Digest</div></div>
        <h1>${title}</h1><p class="muted">${text}</p>${buttons}${note ? `<p class="small muted unsub-note">${note}</p>` : ""}</div>`;
    };
    const call = async action => { try { const { data, error } = await sb.rpc("email_pref", { t, action }); return error ? null : data; } catch { return null; } };
    const openApp = `<button class="btn block" type="button" id="unsubOpen">Open Sports Digest</button>`;
    const wireOpen = () => { const b = document.getElementById("unsubOpen"); if (b) b.onclick = () => location.reload(); };
    const offView = () => {
      page("You're unsubscribed", "No more Sports Digest emails. Your phone alerts, the app and the widget keep working.",
        `<button class="btn block" type="button" id="unsubUndo">Undo: keep sending my email</button>`,
        "You can also turn email back on anytime in My Teams › Settings › Email.");
      document.getElementById("unsubUndo").onclick = async e => {
        e.target.disabled = true; e.target.textContent = "Turning email back on…";
        const r = await call("resume");
        if (r && r.ok) { page("Email is back on", "You'll keep getting the Sports Digest email.", openApp, ""); wireOpen(); }
        else { e.target.disabled = false; e.target.textContent = "Undo: keep sending my email"; toast("Couldn't reach Sports Digest. Check your connection and try again."); }
      };
    };
    page("One moment…", "", "", "");
    const st = await call("status");
    if (!st) { page("Couldn't reach Sports Digest", "Check your connection, then open the link in the email again.", "", ""); return; }
    if (!st.ok) { page("This link doesn't work anymore", "Sign in to change your email settings.", openApp, ""); wireOpen(); return; }
    if (!st.active) return offView();
    page("Stop the Sports Digest email?", "You won't get the daily or weekly email anymore. Your phone alerts, the app and the widget keep working.",
      `<button class="btn primary block" type="button" id="unsubStop">Stop emails</button>`, "Changed your mind? Just close this page.");
    document.getElementById("unsubStop").onclick = async e => {
      e.target.disabled = true; e.target.textContent = "Stopping…";
      const r = await call("stop");
      if (r && r.ok) offView();
      else { e.target.disabled = false; e.target.textContent = "Stop emails"; toast("Couldn't reach Sports Digest. Check your connection and try again."); }
    };
  }
  async function loadInvite() {
    try {
      const { data } = await sb.rpc("get_invite", { c: store.get("pendingInvite") });
      state.invite = data ? { note: data.note || "", from: data.from || "", leagues: data.leagues || [], favorite_teams: data.favorite_teams || [] } : null;
      if (!data) store.set("pendingInvite", null);
    } catch { state.invite = null; }
  }

  async function loadAccount(user) {
    state.user = user;
    if (state.recovering) return renderSetPassword(user);
    $app.innerHTML = `<div class="center muted">Loading your teams…</div>`;
    const { data, error } = await sb.from("subscribers").select("*").eq("id", user.id).maybeSingle();
    if (error) {
      $app.innerHTML = `<div class="center"><p>Couldn't load your settings.</p><p class="small muted">${esc(error.message)}</p>
        <button class="btn" id="retry">Try again</button></div>`;
      document.getElementById("retry").onclick = () => loadAccount(user);
      return;
    }
    state.sub = data;
    state.draft = { ...DEFAULTS, ...(data || {}) };
    if (!data && state.invite) {          // new account from an invite link: start with the suggested teams
      if (state.invite.leagues.length) state.draft.leagues = state.invite.leagues.filter(k => LEAGUE[k]);
      state.draft.favorite_teams = [...state.invite.favorite_teams];
    } else if (data && store.get("pendingInvite")) { store.set("pendingInvite", null); state.invite = null; }
    if (data && data.theme) applyTheme(data.theme);
    if (data) setTimeout(() => keepPhoneOn(true), 1500);   // keep this phone's alerts on (and repair them if the phone dropped them)
    const joinCode = (location.hash.match(/^#join=([0-9a-fA-F]{6,32})$/) || [])[1] || store.get("pendingJoin");
    const chatLink = location.hash.match(/^#chat\/([0-9a-f-]{36})(?:\/([a-z0-9]{2,8}:\d+|general|pickem)(?:\/([a-z]{3,5}))?)?$/);
    const gameLink = (location.hash.match(/^#game\/([a-z]{2,6}:\d{1,14})$/) || [])[1];   // from the widget: one game's page
    if (location.hash === "#admin") state.wantAdmin = true;
    state.tab = data ? (location.hash === "#games" ? "today" : (store.get("tab") || "today")) : "teams";
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
    if (data) loadGroups().then(() => { if (state.tab === "today" && state.days[state.day]) paintToday(); paintChatBadge(); });
    renderApp();
    checkAdmin();
    if (data && joinCode) handleJoin(joinCode.toLowerCase());
    else if (joinCode) store.set("pendingJoin", joinCode);          // finish signing up first, then join
    else if (data && chatLink) { if (chatLink[2] === "pickem") state.pk = { groupId: chatLink[1], view: "picks", setup: false, contest: chatLink[3] }; openGroup(chatLink[1], chatLink[2] || null); }
    else if (data && gameLink) openGame(gameLink);
  }

  function renderNotConfigured() {
    $app.className = "no-tabs";
    $app.innerHTML = `<div class="signin">
      <div class="signin-hero"><img src="icons/icon-512.png?v=2" alt=""><div class="wordmark">Sports Digest</div></div>
      <h1>Almost there</h1>
      <p>This app isn't connected to its database yet. Open <code>config.js</code> and paste in your
      Supabase project URL and anon public key (see the setup guide, step 3).</p></div>`;
  }

  // Sign in with email + password. (The emailed code still works as a backup.)
  function renderSignIn(errorMsg = "", mode = "signin", notice = "") {
    $app.className = "no-tabs";
    const up = mode === "signup";
    $app.innerHTML = `<div class="signin">
      <div class="signin-hero"><img src="icons/icon-512.png?v=2" alt=""><div class="wordmark">Sports Digest</div><div class="tagline">Your teams. Every score. One place.</div></div>
      ${state.invite ? `<div class="notice invite-note">👋 ${state.invite.from ? esc(state.invite.from) + " invited you" : "You're invited"}${state.invite.favorite_teams.length ? `. These teams will be ready for you: <b>${esc(state.invite.favorite_teams.slice(0, 6).join(", "))}${state.invite.favorite_teams.length > 6 ? "…" : ""}</b>` : ""}${state.invite.note ? `<div class="small">“${esc(state.invite.note)}”</div>` : ""}</div>` : ""}
      <h1>${up ? "Create your account" : "Your teams, every morning"}</h1>
      <p class="muted">${up ? "Pick a password you'll use to sign in on any device."
        : "Scores, today's games, tickets and calendar invites, plus a daily email with just the teams you follow."}</p>
      ${notice ? `<p class="notice">${esc(notice)}</p>` : ""}
      <form id="pwForm" class="field" novalidate>
        <label for="email">Email</label>
        <input id="email" type="email" inputmode="email" autocomplete="${up ? "email" : "username"}" placeholder="name@example.com" value="${esc(state.pendingEmail)}" required>
        <label for="password" style="margin-top:10px">Password</label>
        <input id="password" type="password" autocomplete="${up ? "new-password" : "current-password"}" minlength="8" placeholder="${up ? "At least 8 characters" : ""}" required>
        <p class="error ${errorMsg ? "" : "hidden"}" id="err">${esc(errorMsg)}</p>
        <button class="btn primary block" style="margin-top:12px" id="go">${up ? "Create account" : "Sign in"}</button>
      </form>
      ${up ? `<button class="btn link" id="toSignin">Already have an account? Sign in</button>`
           : `<button class="btn link" id="toSignup">New here? Create an account</button>
              <button class="btn link" id="forgot">Forgot password? (or first time setting one)</button>`}
      ${installHint()}
    </div>`;
    const $ = id => document.getElementById(id);
    const email = () => $("email").value.trim();
    const show = msg => { $("err").textContent = msg; $("err").classList.remove("hidden"); };
    const okEmail = () => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email()) || (show("Enter a valid email address."), false);
    const remember = () => { state.pendingEmail = email(); };
    if (up) $("toSignin").onclick = () => { remember(); renderSignIn("", "signin"); };
    else {
      $("toSignup").onclick = () => { remember(); renderSignIn("", "signup"); };
      $("forgot").onclick = async () => {
        if (!okEmail()) return;
        remember();
        const { error } = await sb.auth.resetPasswordForEmail(email(), { redirectTo: location.origin + location.pathname });
        if (error) return show(friendly(error));
        renderSignIn("", "signin", `We emailed a link to ${email()}. Open it, choose a password, then come back here and sign in.`);
      };
    }
    $("pwForm").onsubmit = async ev => {
      ev.preventDefault();
      if (!okEmail()) return;
      const password = $("password").value;
      if (up && password.length < 8) return show("Use at least 8 characters.");
      if (!password) return show("Enter your password.");
      remember();
      const btn = $("go"); btn.disabled = true; btn.textContent = up ? "Creating…" : "Signing in…";
      const res = up
        ? await sb.auth.signUp({ email: email(), password, options: { emailRedirectTo: location.origin + location.pathname } })
        : await sb.auth.signInWithPassword({ email: email(), password });
      btn.disabled = false; btn.textContent = up ? "Create account" : "Sign in";
      if (res.error) {
        if (!up && /invalid login/i.test(res.error.message))
          return show("Wrong email or password. If you used to sign in with a code, tap \"Forgot password?\" to set one.");
        if (/not confirmed/i.test(res.error.message))
          return show("Confirm your email first: open the link we emailed you, then sign in here.");
        return show(friendly(res.error));
      }
      if (res.data.session) return loadAccount(res.data.session.user);
      if (up && res.data.user && Array.isArray(res.data.user.identities) && res.data.user.identities.length === 0)
        return show("That email already has an account. Sign in instead, or tap \"Forgot password?\" on the sign-in screen.");
      // Email confirmation is on: they tap the link once, then sign in with their password.
      renderSignIn("", "signin", `Almost done! We emailed a link to ${email()}. Open it to confirm your email, then come back here and sign in.`);
    };
  }

  function friendly(error) {
    const m = (error && error.message) || "Something went wrong.";
    if (/rate|seconds|limit/i.test(m)) return "Too many tries. Wait a minute, then try again.";
    if (/already registered|already exists/i.test(m)) return "That email already has an account. Sign in instead (or tap \"Forgot password?\").";
    if (/weak|pwned|easy to guess/i.test(m)) return "That password is too easy to guess. Try a longer one.";
    return m;
  }

  // Set a new password (after opening a "reset password" email link, or from My Teams).
  function renderSetPassword(user) {
    $app.className = "no-tabs";
    $app.innerHTML = `<div class="signin">
      <div class="signin-hero"><img src="icons/icon-512.png?v=2" alt=""><div class="wordmark">Sports Digest</div></div>
      <h1>Choose a password</h1>
      <p class="muted">For <strong>${esc(user.email)}</strong>. You'll use it to sign in on your phone and computer.</p>
      <form id="setForm" class="field" novalidate>
        <label for="newpw">New password</label>
        <input id="newpw" type="password" autocomplete="new-password" minlength="8" placeholder="At least 8 characters" required>
        <p class="error hidden" id="err"></p>
        <button class="btn primary block" style="margin-top:12px" id="go">Save password</button>
      </form>
      <button class="btn link" id="cancel">Not now</button>
    </div>`;
    const $ = id => document.getElementById(id);
    $("newpw").focus();
    $("cancel").onclick = () => { state.recovering = false; loadAccount(user); };
    $("setForm").onsubmit = async ev => {
      ev.preventDefault();
      const password = $("newpw").value;
      const show = msg => { $("err").textContent = msg; $("err").classList.remove("hidden"); };
      if (password.length < 8) return show("Use at least 8 characters.");
      $("go").disabled = true;
      const { error } = await sb.auth.updateUser({ password });
      $("go").disabled = false;
      if (error) return show(/different from the old/i.test(error.message) ? "That's your current password. Pick a new one." : friendly(error));
      state.recovering = false;
      toast("Password saved. Use it to sign in from now on.");
      loadAccount(user);
    };
  }

  function installHint() {
    const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    if (standalone) return "";
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const how = ios ? "tap the Share button, then <strong>Add to Home Screen</strong>"
                    : "open your browser menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>";
    return `<div class="install">📱 Put it on your phone: ${how}.</div>`;
  }


  // -------------------------------------------------------------- app shell
  // "No favorites yet" prompt with a button that jumps to the team picker in My Teams.
  const addFavsBox = (msg = "You haven't picked any favorite teams yet.") =>
    `<div class="addfavs"><span>${msg}</span><button type="button" class="btn primary" data-addfavs>★ Add favorite teams</button></div>`;
  function goAddFavs() {
    state.teamsView = "teams"; state.tab = "teams"; store.set("tab", "teams"); renderApp();
    const box = document.getElementById("teamSearch");
    if (box) { box.scrollIntoView({ behavior: "smooth", block: "center" }); setTimeout(() => box.focus({ preventScroll: true }), 350); }
  }
  $app.addEventListener("click", e => { if (e.target.closest("[data-addfavs]")) { e.preventDefault(); goAddFavs(); } });

  function renderApp() {
    closeNewGroupSheet(); closeGroupInfo();
    showHeader();
    $app.className = "";
    const first = !state.sub;
    if (state.tab === "team" && !state.teamView) state.tab = "sched";
    if (state.tab === "game" && !state.gameView) state.tab = "today";
    if (state.tab === "player" && !state.playerView) state.tab = "today";
    if (!["today", "sched", "news", "chat", "teams", "admin", "team", "game", "player"].includes(state.tab) || (state.tab === "chat" && state.chat.ok === false) || (state.tab === "admin" && (!state.isAdmin || first))) state.tab = "today";
    const tab = (key, icon, label) =>
      `<button data-tab="${key}" ${state.tab === key ? 'aria-current="page"' : ""}>${icon}${label}</button>`;
    $app.innerHTML = `
      <div id="view"></div>
      ${first ? "" : `<nav class="tabs" aria-label="Main">
        ${tab("today", ICON.today, "Games")}${tab("sched", ICON.sched, "Schedule")}${tab("news", ICON.news, "News")}${state.chat.ok === false ? "" : tab("chat", ICON.chat, "Chat")}${tab("teams", ICON.teams, "My Teams")}
      </nav>`}`;
    if (first) $app.className = "no-tabs";
    $app.querySelectorAll(".tabs button").forEach(b => b.onclick = () => {
      if (b.dataset.tab === "chat" && state.tab === "chat") state.chat.groupId = null;   // tap Chat again: back to the list
      if (state.chatFrom && b.dataset.tab !== "chat") { state.chatFrom = null; state.chat.thread = null; state.chat.groupId = null; }
      if (b.dataset.tab === "teams") state.teamsView = "teams";
      state.tab = b.dataset.tab; store.set("tab", state.tab); renderApp();
      window.scrollTo(0, 0);
    });
    if (state.tab !== "chat") stopLive();
    const draw = () => {
      if (first || state.tab === "teams") renderTeams();
      else if (state.tab === "news") renderNews();
      else if (state.tab === "sched") renderSched();
      else if (state.tab === "chat") renderChat();
      else if (state.tab === "admin") renderAdmin();
      else if (state.tab === "team") renderTeamPage();
      else if (state.tab === "game") renderGamePage();
      else if (state.tab === "player") renderPlayerPage();
      else renderToday();
    };
    // A tab that fails to draw never leaves a blank screen: forget that tab's loaded data and try again;
    // if it still fails, offer a Reload button.
    try { draw(); } catch (err) {
      console.error("Tab failed to draw, retrying:", err);
      try {
        state.days = {}; state.news = null;
        if (state.tab === "sched" || state.tab === "today") state.sched = null;   // fresh copy (see FRESH)
        if (state.tab === "admin") state.admin = null;
        draw();
      } catch (err2) {
        console.error("Tab failed again:", err2);
        const v = document.getElementById("view");
        if (v) {
          v.innerHTML = `<div class="empty">This page hit a snag.<p><button type="button" class="btn primary" id="snagReload">Reload</button></p></div>`;
          document.getElementById("snagReload").onclick = () => location.reload();
        }
      }
    }
    paintChatBadge();
  }
