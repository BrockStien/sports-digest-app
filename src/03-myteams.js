// My Teams: teams, alerts, email, calendar sync, phone setup, notifications.
// Part of app.js: edit here, then run `node build.mjs` (see README).
  // ------------------------------------------------- My Teams: "Set up on your phone"
  const SCRIPTABLE_URL = "https://apps.apple.com/app/scriptable/id1405459188";
  function phoneSetup() {
    const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const android = /android/i.test(navigator.userAgent);
    const step = (title, body) => `<li><b>${title}</b>${body ? `<span class="small muted">${body}</span>` : ""}</li>`;
    return `
      <h2>Set up on your phone</h2>
      <details class="card howto" id="howHome" ${standalone ? "" : "open"}>
        <summary><span class="ph">📱 Home Screen app</span><span class="pv">${standalone ? "✓ Done" : "2 minutes"}</span></summary>
        ${standalone ? `<p class="notice good">You're using the Home Screen app. 👍</p>` : ""}
        <div class="os ${ios || !android ? "" : "hidden"}"><div class="subhead">iPhone or iPad</div><ol>
          ${step("Open this page in Safari.", "Other browsers on iPhone can't get game alerts.")}
          ${step("Tap the Share button", "The square with an arrow, at the bottom (or top) of the screen. On newer iPhones it may be inside the ••• menu.")}
          ${step("Scroll down and tap “Add to Home Screen”.", "")}
          ${step("Make sure “Open as Web App” is on, then tap Add.", "")}
          ${step("Open Sports Digest from your Home Screen icon and sign in.", "From now on, use the icon instead of Safari.")}
          ${step("Turn on alerts.", "In My Teams → Notifications, tap the button to allow notifications on this phone. iPhones only allow alerts from the Home Screen app.")}
        </ol></div>
        <div class="os ${android || !ios ? "" : "hidden"}"><div class="subhead">Android</div><ol>
          ${step("Open this page in Chrome.", "")}
          ${step("Tap the ⋮ menu (top right).", "")}
          ${step("Tap “Install app” or “Add to Home screen”, then Install.", "")}
          ${step("Open Sports Digest from the new icon and turn on alerts in My Teams → Notifications.", "")}
        </ol></div>
        <div class="os ${ios || android ? "hidden" : ""}"><div class="subhead">Computer</div><ol>
          ${step("In Chrome or Edge, click the install icon at the right end of the address bar.", "Or open the browser menu and choose “Install Sports Digest” / “Apps → Install this site as an app”.")}
        </ol></div>
        ${ios || android ? `<button type="button" class="btn link small" data-show-os>Show steps for other devices</button>` : ""}
      </details>

      <details class="card howto" id="howWidget" ${standalone && ios ? "open" : ""}>
        <summary><span class="ph">🧩 Home Screen widget</span><span class="pv">iPhone &amp; iPad</span></summary>
        <p class="small">Live scores and your next games right on your Home Screen or Lock Screen, using the free <b>Scriptable</b> app.${android ? " (There's no widget for Android yet; use the Home Screen app.)" : ""}</p>
        <ol>
          ${step(`Install <a href="${SCRIPTABLE_URL}" target="_blank" rel="noopener">Scriptable</a> from the App Store.`, "It's free.")}
          <li><b>Copy the widget code.</b>
            <button type="button" class="btn block copy-widget" id="copyWidget">📋 Copy widget code</button>
            <span class="small muted">Or <a href="widget.js" target="_blank" rel="noopener">open the code</a> and copy it yourself.</span></li>
          ${step("Open Scriptable, tap + (top right), and paste.", "Tap and hold in the empty editor, then tap Paste.")}
          ${step("Tap the title at the top and rename it “Sports Digest”, then tap Done.", "")}
          ${step("Tap the Sports Digest script once to run it, choose “Sign in”, and use the same email and password as this app.", "The widget then shows the favorite teams you pick here. Don't have a password yet? Tap “Set or change password” below.")}
          ${step("Add the widget.", "Touch and hold an empty spot on your Home Screen → Edit (top left) → Add Widget → search Scriptable → pick Small, Medium or Large → Add Widget.")}
          ${step("Point it at the script.", "Touch and hold the new widget → Edit Widget → Script: Sports Digest. Leave Parameter empty to use your My Teams favorites.")}
        </ol>
        <div class="subhead">Good to know</div>
        <ul class="small">
          <li><b>Lock Screen:</b> touch and hold the Lock Screen → Customize → Lock Screen → tap the widget area → Scriptable → then tap it to choose the Sports Digest script.</li>
          <li><b>Refreshing:</b> iPhone decides when widgets update, usually every 15–30 minutes. Running the script in Scriptable updates it right away.</li>
          <li><b>Tapping the widget</b> opens Sports Digest in Safari (iPhone doesn't let widgets open Home Screen apps).</li>
          <li><b>Just certain teams?</b> Put them in the widget's Parameter box, e.g. <code>nfl:min, nhl:min</code>.</li>
          <li><b>Says “Sign in”?</b> Open Scriptable, tap the script and sign in again.</li>
        </ul>
      </details>`;
  }
  async function copyWidget(btn) {
    const done = ok => { btn.textContent = ok ? "✓ Copied — now open Scriptable" : "Couldn't copy. Use “open the code” below."; setTimeout(() => btn.textContent = "📋 Copy widget code", 4000); };
    const fetchCode = () => fetch("widget.js", { cache: "no-cache" }).then(r => { if (!r.ok) throw new Error(r.status); return r.text(); });
    try {
      // Safari only allows copying during the tap, so hand it the download as a promise.
      if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": fetchCode().then(t => new Blob([t], { type: "text/plain" })) })]);
      } else {
        await navigator.clipboard.writeText(await fetchCode());
      }
      done(true);
    } catch {
      try {
        const t = document.createElement("textarea"); t.value = await fetchCode(); t.setAttribute("readonly", "");
        t.style.position = "fixed"; t.style.opacity = "0"; document.body.appendChild(t); t.select();
        const ok = document.execCommand("copy"); t.remove(); done(ok);
      } catch { done(false); }
    }
  }
  $app.addEventListener("click", e => {
    const c = e.target.closest("#copyWidget");
    if (c) { e.preventDefault(); copyWidget(c); return; }
    const o = e.target.closest("[data-show-os]");
    if (o) { e.preventDefault(); o.closest(".howto").querySelectorAll(".os").forEach(x => x.classList.remove("hidden")); o.remove(); }
  });

  // ------------------------------------------------------------ calendar sync (My Teams)
  const FN = () => CFG.SUPABASE_URL.replace(/\/$/, "") + "/functions/v1";
  const calUrl = () => state.sub && state.sub.calendar_token ? `${FN()}/calendar?t=${state.sub.calendar_token}` : "";
  function calendarSync() {
    const https = calUrl();
    if (!https) return "";
    const webcal = https.replace(/^https:/, "webcal:");
    const on = state.sub.calendar_on !== false;
    const remove = `<details class="cal-remove"><summary>Remove it from your calendar completely</summary>
        <p class="small">Turning sync off already clears the games. To also remove the empty “Sports Digest” calendar:</p>
        <ul class="small">
          <li><b>iPhone:</b> Settings → Apps → Calendar → Calendar Accounts → Subscribed Calendars → Sports Digest → Delete Account. (On older iPhones: Settings → Calendar → Accounts.)</li>
          <li><b>Mac:</b> Calendar app → right-click “Sports Digest” in the sidebar → Unsubscribe.</li>
          <li><b>Google Calendar:</b> on a computer, hover “Sports Digest” under Other calendars → ⋮ → Settings → Unsubscribe.</li>
          <li><b>Outlook:</b> right-click the calendar → Remove.</li>
        </ul></details>`;
    if (!on) return `
      <h2>Calendar sync</h2>
      <div class="card calsync">
        <p class="small"><b>Calendar sync is off.</b> Sports Digest games are being cleared from any calendar you added them to. That happens the next time your calendar checks for updates, usually within a few hours.</p>
        <button type="button" class="btn block primary" data-cal-on="1">Turn calendar sync back on</button>
        ${remove}
      </div>`;
    return `
      <h2>Calendar sync</h2>
      <div class="card calsync">
        <p class="small">All your teams' games in your phone's calendar, with TV channels and ticket prices. When a time changes or a game ends, your calendar updates by itself, and adding or removing favorites here updates it too.</p>
        <a class="btn block primary" href="${esc(webcal)}">📅 Add to iPhone / Mac Calendar</a>
        <a class="btn block" href="https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}" target="_blank" rel="noopener">Add to Google Calendar</a>
        <button type="button" class="btn block" data-copy-cal>Copy link (Outlook and others)</button>
        <p class="small muted">On iPhone, tap the first button, then <b>Subscribe</b> → <b>Add</b>. Your phone checks for changes every few hours.</p>
        <button type="button" class="btn block" data-cal-on="0">Turn off calendar sync</button>
        <p class="small muted">Turning it off clears the games from your calendar automatically, so there's nothing to delete. The link is private to you; if you shared it by mistake, <button type="button" class="btn link small" data-reset-cal>get a new link</button> (the old one clears itself, then subscribe again with the button above).</p>
        ${remove}
      </div>`;
  }
  $app.addEventListener("click", async e => {
    const tog = e.target.closest("[data-cal-on]");
    if (e.target.closest("[data-copy-cal]")) {
      e.preventDefault();
      try { await navigator.clipboard.writeText(calUrl()); toast("Calendar link copied"); } catch { toast(calUrl()); }
    } else if (tog) {
      e.preventDefault();
      const on = tog.dataset.calOn === "1";
      tog.disabled = true;
      const { error } = await sb.from("subscribers").update({ calendar_on: on }).eq("id", state.user.id);
      tog.disabled = false;
      if (error) { toast("Couldn't change it: " + error.message); return; }
      state.sub.calendar_on = on; state.draft.calendar_on = on;
      toast(on ? "Calendar sync is back on. Games return at your calendar's next update." : "Calendar sync is off. The games will clear from your calendar within a few hours.");
      renderApp();
      const c = document.querySelector(".calsync"); if (c) c.scrollIntoView({ block: "center" });
    } else if (e.target.closest("[data-reset-cal]")) {
      e.preventDefault();
      const token = crypto.randomUUID();
      const { error } = await sb.from("subscribers").update({ calendar_token: token }).eq("id", state.user.id);
      if (error) { toast("Couldn't reset: " + error.message); return; }
      state.sub.calendar_token = token; state.draft.calendar_token = token;
      toast("New calendar link made. Subscribe again with the button above.");
      renderApp();
    }
  });

  // ---------------------------------------------------------------- my teams
  // Team lists come through our Supabase "teams" function (ESPN doesn't let web pages load them directly).
  async function loadTeams(keys) {
    await Promise.all(keys.filter(k => !state.teams[k] && LEAGUE[k]).map(k => {
      state.teamLoads = state.teamLoads || {};
      if (state.teamLoads[k]) return state.teamLoads[k];        // already loading: wait for that one
      return (state.teamLoads[k] = (async () => {
        const cacheKey = "teams6:" + k;   // bump the number to make every phone fetch fresh lists
        const cached = store.get(cacheKey);
        state.featured = state.featured || {};
        if (cached && cached.list && cached.list.length && Date.now() - cached.at < (isPeople(k) ? 6 * 36e5 : 7 * 864e5)) { state.teams[k] = cached.list; state.confs[k] = cached.confs || []; state.featured[k] = cached.featured || []; return; }
        let confs = [], featured = [];
        let list = [];
        try {
          const data = await getJSON(`${CFG.SUPABASE_URL.replace(/\/$/, "")}/functions/v1/teams?league=${encodeURIComponent(k)}&v=5`);
          const tidy = c => String(c || "").replace(/^FCS · FCS /, "FCS ");
          list = (data.teams || []).map(t => ({ id: String(t.id || ""), name: t.name, abbr: t.abbr || "", nick: t.nick || "", short: t.short || "", league: k, logo: t.logo || "", conf: tidy(t.conf) }));
          confs = (data.conferences || []).map(tidy);
          featured = (data.featured || []).filter(Boolean);
        } catch { /* try ESPN directly below */ }
        if (!list.length && !isPeople(k)) {
          try {
            const lg = LEAGUE[k];
            const data = await getJSON(`${ESPN}/${lg.path}/teams?` + qs(lg.teamParams || { limit: "100" }));
            list = ((((data.sports || [])[0] || {}).leagues || [{}])[0].teams || []).map(x => x.team || x).filter(t => t.displayName)
              .map(t => ({ id: String(t.id || ""), name: t.displayName, abbr: t.abbreviation || "", nick: t.name || "", league: k, logo: (t.logos && t.logos[0] && t.logos[0].href) || "" }));
          } catch { /* shown as "couldn't load" */ }
        }
        if (list.length) { state.teams[k] = list; state.confs[k] = confs; state.featured[k] = featured; store.set(cacheKey, { at: Date.now(), list, confs, featured }); }
        else state.teamsFailed = true;
      })().finally(() => { delete state.teamLoads[k]; }));
    }));
  }

  function renderTeams() {
    const d = state.draft;
    const first = !state.sub;
    const view = document.getElementById("view");
    // My Teams = name, leagues, favorites. Settings = everything else, in groups that fold open.
    // (Both are rendered; CSS shows one, so all the wiring below finds its elements.)
    const mode = first ? "teams" : (state.teamsView || "teams");
    const noH2 = html => html.replace(/<h2>[^<]*<\/h2>/, "");
    const groups = store.get("setGroups") || {};
    const grp = (k, icon, title, sub, body) => `<details class="card set-group" data-grp="${k}" ${groups[k] ? "open" : ""}>
        <summary><span class="sg-icon">${icon}</span><span class="sg-t"><b>${title}</b><span class="small muted">${sub}</span></span><span class="chev">›</span></summary>
        <div class="sg-body">${body}</div></details>`;
    view.innerHTML = `
      <div class="mode-${mode}">
      <header class="top brand-head"><div>
        ${mode === "settings" ? `<button class="btn link back" type="button" id="toTeams">‹ My Teams</button><h1>Settings</h1>`
          : `<div class="kicker">${first ? "Welcome" : "Your teams"}</div><h1>${first ? "Pick your teams" : "My Teams"}</h1>`}
      </div>${mode === "teams" && !first ? `<button class="icon-btn" type="button" id="toSettings" aria-label="Settings">⚙︎</button>` : ""}</header>
      ${first ? `<p class="muted">Pick the leagues and teams you follow, then tap the button at the bottom. That's it: email, alerts and the rest start with good defaults, and you can change them any time in Settings.</p>` : ""}

      <div class="pg-teams">
      <div class="field">
        <label for="name">Your first name <span class="muted" style="font-weight:400">(for "Good morning, ___")</span></label>
        <input id="name" type="text" maxlength="60" autocomplete="given-name" value="${esc(d.name)}">
      </div>

      <div class="field">
        <span class="label">Leagues</span>
        <div class="leagues">${LEAGUES.map(l => `
          <label class="check"><input type="checkbox" data-league="${l.key}" ${d.leagues.includes(l.key) ? "checked" : ""}>${esc(l.name)}</label>`).join("")}
        </div>
        <p class="error hidden" id="leagueErr">Pick at least one league.</p>
      </div>

      <div class="field">
        <label for="pickLeague">Favorite teams</label>
        <div class="chips" id="chips"></div>
        <div class="search-wrap">
          <input id="teamSearch" type="search" placeholder="🔍 Find a team, golfer, fighter or driver" autocomplete="off" enterkeyhint="search">
          <div class="results hidden" id="results"></div>
        </div>
        <div id="quickPicks" class="quick-picks"></div>
        <details class="browse-all" id="browseAll">
          <summary>Browse all teams &amp; athletes by league</summary>
          <div class="picker stack">
            <select id="pickLeague" aria-label="League"></select>
            <select id="pickConf" aria-label="Conference" class="hidden"></select>
            <select id="pickTeam" aria-label="Team"></select>
          </div>
        </details>
        <p class="hint" id="teamHint">${first ? "Search for any team or athlete. Picking one from a sport you haven't checked turns that sport on." : "Favorites save as soon as you add or remove them. Picking one from a sport you haven't checked turns that sport on."}</p>
      </div>
      ${first ? "" : `<section class="card players-card" id="playersCard">${playersCardBody()}</section>`}
      ${first ? "" : `<button type="button" class="card set-link" id="openSettings"><span class="sg-icon">⚙︎</span><span class="sg-t"><b>Settings</b><span class="small muted">Email, alerts, calendar, phone & widget, appearance, account</span></span><span class="chev">›</span></button>`}
      </div>

      <div class="pg-settings">
        <div id="adminSlot">${first ? "" : adminLink()}</div>
        ${grp("email", "📧", "Email", "How often, style, time zone, headlines", `
      <div class="card">
        <div class="switch-row"><div class="txt"><div>Send me email</div><span class="small muted">Arrives around 6:45 AM Arizona time. Turn off to just use the app.</span></div>
          <label class="switch"><input type="checkbox" id="active" ${d.active ? "checked" : ""} aria-label="Send me email"><span></span></label></div>
        <div class="switch-row"><div class="txt"><div>How often</div><span class="small muted">Weekly = a Sunday “week ahead”: last week's results and the next 7 days</span></div>
          <select id="email_frequency" aria-label="How often">${[["daily", "Every day"], ["weekly", "Weekly (Sunday)"], ["both", "Daily + weekly"]].map(([v, l]) => `<option value="${v}" ${d.email_frequency === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <div class="switch-row"><div class="txt"><div>Style</div><span class="small muted">Compact = one line per game, fewer headlines, no pictures</span></div>
          <select id="email_style" aria-label="Email style">${[["detailed", "Detailed"], ["compact", "Compact"]].map(([v, l]) => `<option value="${v}" ${d.email_style === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <div class="switch-row"><div class="txt"><div>Time zone</div><span class="small muted">For game times</span></div>
          <select id="timezone" aria-label="Time zone">${tzOptions(d.timezone)}</select></div>
        <div class="switch-row"><div class="txt"><div>Ticket links</div></div>
          <select id="ticket_links" aria-label="Ticket links">${opts(d.ticket_links)}</select></div>
        <div class="switch-row"><div class="txt"><div>Add-to-calendar links</div></div>
          <select id="calendar_links" aria-label="Calendar links">${opts(d.calendar_links)}</select></div>
        <div class="switch-row"><div class="txt"><div>Attach calendar file</div><span class="small muted">Adds your teams' games in one tap</span></div>
          <label class="switch"><input type="checkbox" id="calendar_attachment" ${d.calendar_attachment ? "checked" : ""} aria-label="Attach calendar file"><span></span></label></div>
        <div class="switch-row"><div class="txt"><div>Calendar reminder</div><span class="small muted">Minutes before game time</span></div>
          <input type="number" id="reminder_minutes" min="0" max="1440" step="5" value="${esc(d.reminder_minutes)}" aria-label="Reminder minutes"></div>
        <div class="switch-row"><div class="txt"><div>Headlines per league</div><span class="small muted">0 turns headlines off</span></div>
          <input type="number" id="headlines_per_league" min="0" max="10" step="1" value="${esc(d.headlines_per_league)}" aria-label="Headlines per league"></div>
        <div class="switch-row"><div class="txt"><div>Only news about my teams</div></div>
          <label class="switch"><input type="checkbox" id="favorites_only_headlines" ${d.favorites_only_headlines ? "checked" : ""} aria-label="Only news about my teams"><span></span></label></div>
      </div>

`)}
        ${PUSH_ON ? grp("alerts", "🔔", "Alerts", "Turn on for this phone, choose which alerts", notifySection(d)) : ""}
        ${first ? "" : grp("calendar", "📅", "Calendar sync", "Your games in your phone's calendar", noH2(calendarSync()))}
        ${grp("phone", "📱", "Phone & widget", "Home Screen app and widget setup", noH2(phoneSetup()))}
        ${grp("look", "🎨", "Appearance", "Light, dark or match your phone", `
          <div class="theme-pick" role="group" aria-label="Appearance">
            ${[["system", "System", "linear-gradient(135deg,#fff 50%,#1b1b1f 50%)"], ["light", "Light", "#fff"], ["dark", "Dark", "#1b1b1f"]].map(([k, label, bg]) =>
              `<button type="button" data-theme-pick="${k}" aria-pressed="${(d.theme || "system") === k}"><span class="sw" style="background:${bg}"></span>${label}</button>`).join("")}
          </div>
          <p class="hint">System matches your phone's light or dark setting. Saves right away.</p>`)}
        ${grp("account", "👤", "Account", esc(state.user.email), `
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="btn" id="setpw">Set or change password</button>
            <button class="btn" id="signout">Sign out</button>
            ${first ? "" : `<button class="btn danger" id="remove">Delete my settings</button>`}
          </div>`)}
      </div>

      <div class="savebar"><button class="btn primary block" id="save">${first ? "Start my daily email" : "Save changes"}</button></div>
      ${first ? `<p class="small muted center">Signed in as ${esc(state.user.email)} · <button type="button" class="btn link small" id="firstSignout">Sign out</button></p>` : ""}
      </div>`;
    const toS = () => { state.teamsView = "settings"; renderTeams(); window.scrollTo(0, 0); };
    const toT = () => { state.teamsView = "teams"; renderTeams(); window.scrollTo(0, 0); };
    ["toSettings", "openSettings"].forEach(id => { const b = view.querySelector("#" + id); if (b) b.onclick = toS; });
    const tt = view.querySelector("#toTeams"); if (tt) tt.onclick = toT;
    const fso = view.querySelector("#firstSignout"); if (fso) fso.onclick = () => view.querySelector("#signout").click();
    view.querySelectorAll("details[data-grp]").forEach(dt => dt.addEventListener("toggle", () => {
      const m = { ...(store.get("setGroups") || {}) }; m[dt.dataset.grp] = dt.open; store.set("setGroups", m);
    }));

    // leagues
    view.querySelectorAll("[data-league]").forEach(cb => cb.onchange = () => {
      const k = cb.dataset.league;
      d.leagues = cb.checked ? [...new Set([...d.leagues, k])] : d.leagues.filter(x => x !== k);
      d.leagues = LEAGUES.map(l => l.key).filter(x => d.leagues.includes(x));
      document.getElementById("leagueErr").classList.add("hidden");
      paintPicker(cb.checked ? k : null);
      paintQuickPicks();
    });
    // simple fields
    view.querySelector("#name").oninput = e => d.name = e.target.value;
    ["timezone", "ticket_links", "calendar_links", "email_frequency", "email_style"].forEach(id => view.querySelector("#" + id).onchange = e => d[id] = e.target.value);
    ["active", "calendar_attachment", "favorites_only_headlines"].forEach(id => view.querySelector("#" + id).onchange = e => d[id] = e.target.checked);
    ["reminder_minutes", "headlines_per_league"].forEach(id => view.querySelector("#" + id).oninput = e => d[id] = e.target.value);
    if (PUSH_ON) wireNotify(view, d);
    wirePlayers();

    paintChips();
    paintPicker();
    view.querySelector("#pickLeague").onchange = e => { state.pickConf = ""; paintPicker(e.target.value); };
    view.querySelector("#pickConf").onchange = e => { state.pickConf = e.target.value; paintPicker(); };
    const search = view.querySelector("#teamSearch");
    search.oninput = () => paintResults(search.value);
    search.onfocus = () => loadTeams(LEAGUES.map(l => l.key)).then(() => paintResults(search.value));   // every sport, not just checked ones
    search.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); const b = document.querySelector("#results button"); if (b) b.click(); } };
    view.querySelector("#pickTeam").onchange = e => { if (e.target.value) addFavorite(e.target.value, view.querySelector("#pickLeague").value); };
    paintQuickPicks();

    view.querySelector("#save").onclick = save;
    view.querySelectorAll("[data-theme-pick]").forEach(b => b.onclick = async () => {
      const t = b.dataset.themePick;
      d.theme = t; applyTheme(t);
      view.querySelectorAll("[data-theme-pick]").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
      // Saved right away (no need to tap Save) once the account has settings.
      if (state.sub) {
        const { error } = await sb.from("subscribers").update({ theme: t }).eq("id", state.user.id);
        if (!error) state.sub.theme = t;
      }
    });
    view.querySelector("#setpw").onclick = () => renderSetPassword(state.user);
    view.querySelector("#signout").onclick = async () => { store.set("pushSignedOut", true); await phoneOff(true); await sb.auth.signOut({ scope: "local" }); };   /* only this phone: the widget and other devices stay signed in */
    const rm = view.querySelector("#remove");
    if (rm) rm.onclick = removeMe;
  }

  const opts = v => [["favorites", "My teams only"], ["all", "All games"], ["none", "Off"]]
    .map(([k, label]) => `<option value="${k}" ${v === k ? "selected" : ""}>${label}</option>`).join("");
  function tzOptions(v) {
    const list = TIMEZONES.some(t => t[0] === v) ? TIMEZONES : [[v, v], ...TIMEZONES];
    return list.map(([k, label]) => `<option value="${esc(k)}" ${v === k ? "selected" : ""}>${esc(label)}</option>`).join("");
  }

  function paintChips() {
    const d = state.draft;
    const box = document.getElementById("chips");
    if (!box) return;
    box.innerHTML = d.favorite_teams.length
      ? d.favorite_teams.map((t, i) => `<span class="chip"><span class="star">★</span> ${esc(t)}<button aria-label="Remove ${esc(t)}" data-rm="${i}">×</button></span>`).join("")
      : `<span class="small muted">No favorites yet.</span>`;
    box.querySelectorAll("[data-rm]").forEach(b => b.onclick = () => {
      const gone = d.favorite_teams.splice(+b.dataset.rm, 1)[0]; paintChips(); paintQuickPicks(); paintPicker();
      saveFavs().then(ok => ok && toast(`Removed ${gone}`));
    });
  }


  // Add a favorite. If it's from a sport that isn't checked, check it (with Undo). Saves right away once the
  // account exists (first-time setup still saves with the button at the bottom).
  function addFavorite(name, league) {
    const d = state.draft;
    name = String(name || "").trim().slice(0, 60);
    if (!name) return;
    if (d.favorite_teams.some(t => t.toLowerCase() === name.toLowerCase())) { toast(`${name} is already a favorite`); paintPicker(); return; }
    if (d.favorite_teams.length >= 60) { toast("That's the limit of 60 favorites"); return; }
    const turnOn = league && LEAGUE[league] && !d.leagues.includes(league) ? league : null;
    d.favorite_teams.push(name);
    if (turnOn) {
      d.leagues = LEAGUES.map(l => l.key).filter(x => x === turnOn || d.leagues.includes(x));
      const cb = document.querySelector(`[data-league="${turnOn}"]`); if (cb) cb.checked = true;
      const le = document.getElementById("leagueErr"); if (le) le.classList.add("hidden");
    }
    paintChips(); paintPicker(); paintQuickPicks();
    const s = document.getElementById("teamSearch");
    if (s && s.value) { s.value = ""; paintResults(""); }
    const undo = () => {
      d.favorite_teams = d.favorite_teams.filter(t => t !== name);
      if (turnOn) { d.leagues = d.leagues.filter(x => x !== turnOn); const cb = document.querySelector(`[data-league="${turnOn}"]`); if (cb) cb.checked = false; }
      paintChips(); paintPicker(); paintQuickPicks(); saveFavs();
    };
    saveFavs().then(ok => {
      if (!ok && state.sub) return;
      toastUndo(turnOn ? `★ ${name} added · turned on ${LEAGUE[turnOn].name}` : `★ ${name} added`, undo);
    });
  }
  // Favorites and leagues save on their own (no Save button needed) once the account exists.
  async function saveFavs() {
    if (!state.sub) return true;   // first-time setup: the Save button creates the account
    const d = state.draft;
    if (!d.leagues.length) return false;
    const { error } = await sb.from("subscribers").update({ favorite_teams: d.favorite_teams, leagues: d.leagues }).eq("id", state.user.id);
    if (error) { toast("Couldn't save: " + error.message); return false; }
    state.sub.favorite_teams = [...d.favorite_teams]; state.sub.leagues = [...d.leagues];
    state.days = {}; state.sched = null;   // Games and Schedule pick up the change
    return true;
  }
  function toastUndo(msg, undo) {
    toast(msg);
    const b = document.createElement("button"); b.type = "button"; b.className = "toast-undo"; b.textContent = "Undo";
    b.onclick = () => { undo(); $toast.classList.remove("show"); $toast.classList.remove("has-undo"); };
    $toast.appendChild(b); $toast.classList.add("has-undo");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $toast.classList.remove("show"); $toast.classList.remove("has-undo"); }, 6000);   // a little longer, to reach Undo
  }
  // One-tap quick picks: big names in golf, UFC and racing (not already favorites).
  const QUICK = [["pga", "⛳ Golf", "most top-10s lately"], ["ufc", "🥊 UFC", "recent and upcoming main events"], ["f1", "🏁 F1", "standings"], ["nascar", "🏁 NASCAR", "standings"]];
  async function paintQuickPicks() {
    const box = document.getElementById("quickPicks");
    if (!box) return;
    const d = state.draft, chosen = new Set(d.favorite_teams.map(t => t.toLowerCase()));
    const draw = () => {
      const rows = QUICK.map(([k, label, why]) => {
        const names = ((state.featured || {})[k] || []).filter(n => !chosen.has(n.toLowerCase())).slice(0, 8);
        return names.length ? `<div class="qp-h">${esc(label)} <span>${esc(why)}</span></div><div class="qp-row">${names.map(n => `<button type="button" class="qp" data-qp="${esc(k)}" data-name="${esc(n)}">＋ ${esc(n)}</button>`).join("")}</div>` : "";
      }).join("");
      box.innerHTML = rows ? `<div class="small muted qp-title">Quick picks</div>${rows}` : "";
      box.querySelectorAll("[data-qp]").forEach(b => b.onclick = () => addFavorite(b.dataset.name, b.dataset.qp));
    };
    draw();
    const need = QUICK.map(q => q[0]).filter(k => !(state.featured || {})[k]);
    if (need.length) { await loadTeams(need); if (document.getElementById("quickPicks") === box) draw(); }
  }

  async function paintPicker(leagueKey) {
    const d = state.draft;
    const lgSel = document.getElementById("pickLeague"), teamSel = document.getElementById("pickTeam");
    if (!lgSel || !teamSel) return;
    const teamLeagues = [...d.leagues.filter(k => LEAGUE[k]), ...LEAGUES.map(l => l.key).filter(k => !d.leagues.includes(k))];
    lgSel.disabled = false;
    const cur = leagueKey && teamLeagues.includes(leagueKey) ? leagueKey
      : teamLeagues.includes(lgSel.value) ? lgSel.value : teamLeagues[0];
    lgSel.innerHTML = teamLeagues.map(k => `<option value="${k}" ${k === cur ? "selected" : ""}>${esc(LEAGUE[k].name)}</option>`).join("");
    teamSel.classList.remove("hidden");
    if (!state.teams[cur]) {
      teamSel.disabled = true; teamSel.innerHTML = `<option>Loading teams…</option>`;
      await loadTeams([cur]);
      if (document.getElementById("pickLeague") !== lgSel || lgSel.value !== cur) return;   // screen or league changed meanwhile
    }
    const chosen = new Set(d.favorite_teams.map(t => t.toLowerCase()));
    const all = [...(state.teams[cur] || [])].sort((a, b) => a.name.localeCompare(b.name));
    // College: conference dropdown, and the team list grouped by conference.
    const confSel = document.getElementById("pickConf");
    const confs = state.confs[cur] || [];
    if (confSel) {
      confSel.classList.toggle("hidden", !confs.length);
      if (state.pickConf && !confs.includes(state.pickConf)) state.pickConf = "";
      const word = ["cfb", "cbb", "chk"].includes(cur) ? "conferences" : "divisions";
      confSel.innerHTML = `<option value="">All ${word}</option>` +
        confs.map(c => `<option value="${esc(c)}" ${c === state.pickConf ? "selected" : ""}>${esc(c)}</option>`).join("");
    }
    const list = confs.length && state.pickConf ? all.filter(t => t.conf === state.pickConf) : all;
    const opt = t => `<option value="${esc(t.name)}" ${chosen.has(t.name.toLowerCase()) ? "disabled" : ""}>${esc(t.name)}${chosen.has(t.name.toLowerCase()) ? " ★" : ""}</option>`;
    teamSel.disabled = !list.length;
    teamSel.innerHTML = !list.length ? (isPeople(cur)
        ? `<option>No list right now. Use the search box above.</option>`
        : `<option>Couldn't load teams. Close and reopen the app to try again.</option>`)
      : `<option value="">＋ Choose a ${isPeople(cur) ? PEOPLE[LEAGUE[cur].kind] : "team"}…</option>` + (confs.length && !state.pickConf
        ? confs.map(c => `<optgroup label="${esc(c)}">${list.filter(t => t.conf === c).map(opt).join("")}</optgroup>`).join("")
        : list.map(opt).join(""));
  }

  // Search box: matching teams from all your leagues, tap one to add it.
  function paintResults(q) {
    const box = document.getElementById("results");
    if (!box) return;
    q = q.trim().toLowerCase();
    if (q.length < 2) { box.classList.add("hidden"); box.innerHTML = ""; return; }
    const d = state.draft;
    const chosen = new Set(d.favorite_teams.map(t => t.toLowerCase()));
    const pool = LEAGUES.map(l => l.key).flatMap(k => state.teams[k] || []);
    const hay = t => [t.name, t.abbr, t.nick, t.short, t.conf].join(" ").toLowerCase();
    const hits = pool.filter(t => !chosen.has(t.name.toLowerCase()) && (hay(t).includes(q) || t.abbr.toLowerCase() === q))
      .sort((a, b) => (a.name.toLowerCase().startsWith(q) ? 0 : 1) - (b.name.toLowerCase().startsWith(q) ? 0 : 1) || a.name.localeCompare(b.name))
      .slice(0, 25);
    const loading = LEAGUES.some(l => !state.teams[l.key]);
    box.innerHTML = hits.length
      ? hits.map((t, i) => `<button type="button" data-hit="${i}">
          ${t.logo && !isPeople(t.league) ? `<img class="logo" src="${esc(t.logo)}" alt="" loading="lazy">` : `<span class="logo sport-ic">${SPORT_IC[LEAGUE[t.league].kind || t.league] || "★"}</span>`}<span>${esc(t.name)}</span>
          <span class="lg">${esc(LEAGUE[t.league].name)}${t.conf ? " · " + esc(t.conf) : ""}${d.leagues.includes(t.league) ? "" : " · turns it on"}</span></button>`).join("")
      : `<div class="small muted" style="padding:10px 12px">${loading ? "Searching…" : "Nothing matches yet. Check the spelling."}</div>`;
    box.classList.remove("hidden");
    box.querySelectorAll("[data-hit]").forEach(b => b.onclick = () => addFavorite(hits[+b.dataset.hit].name, hits[+b.dataset.hit].league));
    // Golf and UFC: also ask ESPN's player search, so anyone can be found (not just recent fields and cards).
    const peopleOn = Object.keys(ESPN_PEOPLE);   // golfers and fighters, whether or not those sports are on
    if (q.length >= 3) espnPeople(q, peopleOn).then(found => {
      if ((document.getElementById("teamSearch") || {}).value?.trim().toLowerCase() !== q) return;   // typed more since
      const seen = new Set([...hits.map(t => t.name.toLowerCase()), ...chosen]);
      const extra = found.filter(f => !seen.has(f.name.toLowerCase())).slice(0, 10);
      if (!extra.length) return;
      if (!hits.length) box.innerHTML = "";
      box.insertAdjacentHTML("beforeend", extra.map((f, i) => `<button type="button" data-espn="${i}"><span class="logo sport-ic">${SPORT_IC[LEAGUE[f.league].kind] || "★"}</span><span>${esc(f.name)}</span><span class="lg">${esc(LEAGUE[f.league].name)}${d.leagues.includes(f.league) ? "" : " · turns it on"}</span></button>`).join(""));
      box.querySelectorAll("[data-espn]").forEach(b => b.onclick = () => addFavorite(extra[+b.dataset.espn].name, extra[+b.dataset.espn].league));
    });
  }
  const SPORT_IC = { golf: "⛳", fight: "🥊", race: "🏁", nfl: "🏈", cfb: "🏈", nba: "🏀", wnba: "🏀", cbb: "🏀", chk: "🏒", nhl: "🏒", mlb: "⚾" };
  // ESPN player search (golfers, fighters). Results are cached for this visit.
  const ESPN_PEOPLE = { pga: "pga", ufc: "ufc" };
  const peopleCache = new Map();
  let peopleTimer = null;
  function espnPeople(q, leagues) {
    const key = q + "|" + leagues.join(",");
    if (peopleCache.has(key)) return Promise.resolve(peopleCache.get(key));
    clearTimeout(peopleTimer);
    return new Promise(res => { peopleTimer = setTimeout(async () => {
      try {
        const j = await getJSON(`https://site.web.api.espn.com/apis/search/v2?query=${encodeURIComponent(q)}&limit=25&type=player`);
        const out = [];
        for (const r of j.results || []) for (const c of r.contents || []) {
          const lg = leagues.find(k => c.type === "player" && (c.defaultLeagueSlug === ESPN_PEOPLE[k] || (k === "ufc" && c.sport === "mma")));
          if (lg && c.displayName) out.push({ name: c.displayName, league: lg });
        }
        peopleCache.set(key, out); res(out);
      } catch (e) { res([]); }
    }, 300); });
  }

  function clampInt(v, lo, hi, dflt) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
  }

  async function save() {
    const d = state.draft;
    if (!d.leagues.length) {
      const e = document.getElementById("leagueErr");
      e.classList.remove("hidden"); e.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const row = { id: state.user.id, email: state.user.email };
    for (const f of FIELDS) row[f] = d[f];
    row.name = String(d.name || "").trim().slice(0, 60);
    row.reminder_minutes = clampInt(d.reminder_minutes, 0, 1440, 30);
    row.headlines_per_league = clampInt(d.headlines_per_league, 0, 10, 3);
    if (PUSH_ON) {
      row.notify_start_minutes = clampInt(d.notify_start_minutes, 5, 180, 30);
      row.notify_digest_hour = clampInt(d.notify_digest_hour, 0, 23, 7);
      row.notify_ticket_price = clampInt(d.notify_ticket_price, 1, 5000, 75);
      row.quiet_hours = !!d.quiet_hours;
      row.quiet_start = clampInt(d.quiet_start, 0, 23, 23);
      row.quiet_end = clampInt(d.quiet_end, 0, 23, 7);
    }
    const btn = document.getElementById("save");
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = "Saving…";
    const { data, error } = await sb.from("subscribers").upsert(row).select().single();
    btn.disabled = false; btn.textContent = label;
    if (error) { toast("Couldn't save: " + error.message); return; }
    const first = !state.sub;
    state.sub = data;
    state.draft = { ...DEFAULTS, ...data };
    state.days = {};
    state.news = null;
    state.newsMine = null;
    if (first) {
      if (store.get("pendingInvite")) { sb.rpc("use_invite", { c: store.get("pendingInvite") }).then(() => {}, () => {}); store.set("pendingInvite", null); state.invite = null; }
      state.tab = "today"; store.set("tab", "today");
      renderApp();
      loadGroups();
      const pj = store.get("pendingJoin");
      if (pj) { handleJoin(String(pj).toLowerCase()); return; }
      toast("You're in! Your first email arrives tomorrow morning.");
    } else {
      toast(data.active ? `Saved. Changes apply to your next email.` : "Saved. Email is off; everything is still in the app.");
    }
  }

  async function removeMe() {
    if (!window.confirm("Delete your settings and stop the daily email? You can sign up again any time.")) return;
    const { error } = await sb.from("subscribers").delete().eq("id", state.user.id);
    if (error) { toast("Couldn't delete: " + error.message); return; }
    if (PUSH_ON) { await phoneOff(true); await sb.from("push_subscriptions").delete().eq("user_id", state.user.id); }
    await sb.auth.signOut();
    toast("Deleted. You won't get any more emails.");
  }


  // ----------------------------------------------------------- notifications
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

  // ---- Players you follow (any team): list, and a search box (ESPN's player search).
  function playersCardBody() {
    const list = myPlayers();
    return `<div class="card-head"><span>⭐ Players you follow</span><span class="small muted">${list.length || ""}</span></div>
      ${list.map(p => `<div class="row pf-row"><div class="pf-t">${playerLink(p.league, { id: p.id, displayName: p.name }, p.name)}
          <div class="small muted">${esc([p.team, (LEAGUE[p.league] || {}).name].filter(Boolean).join(" · "))}</div></div>${followBtn(p.league, p.id, p.name, p.team_id, p.team)}</div>`).join("")}
      <div class="row pf-search"><input type="search" id="plSearch" placeholder="Find a player, e.g. Kaprizov" autocomplete="off" aria-label="Find a player"></div>
      <div id="plResults"></div>
      <p class="hint pf-hint">${list.length ? "You'll get an alert after each big game." : "Follow players on any team and get an alert after their big games."} You can also tap ☆ on a team's roster or a player's page.</p>`;
  }
  // ESPN's search: league from the result's league slug, player id from its uid ("s:70~l:90~a:3942335").
  const slugToLeague = slug => Object.keys(LEAGUE).find(k => !isPeople(k) && LEAGUE[k].path && LEAGUE[k].path.split("/").pop() === slug);
  function wirePlayers() {
    const box = document.getElementById("playersCard");
    if (!box) return;
    const inp = box.querySelector("#plSearch"), out = box.querySelector("#plResults");
    let t = null, seq = 0;
    inp.oninput = () => {
      clearTimeout(t);
      const q = inp.value.trim();
      if (q.length < 3) { out.innerHTML = ""; return; }
      t = setTimeout(async () => {
        const my = ++seq;
        out.innerHTML = `<div class="row small muted">Searching…</div>`;
        try {
          const j = await getJSON(`https://site.web.api.espn.com/apis/search/v2?${qs({ query: q, limit: 12, type: "player" })}`);
          if (my !== seq) return;
          const hits = ((j.results || []).find(r => r.type === "player") || {}).contents || [];
          const rows = hits.map(c => ({ league: slugToLeague(c.defaultLeagueSlug || c.league || ""), id: ((/a:(\d+)/.exec(c.uid || "")) || [])[1], name: c.displayName || "", team: c.subtitle || "" }))
            .filter(r => r.league && r.id).slice(0, 8);
          out.innerHTML = rows.length ? rows.map(r => `<div class="row pf-row pf-hit"><div class="pf-t"><b>${esc(r.name)}</b><div class="small muted">${esc([r.team, LEAGUE[r.league].name].filter(Boolean).join(" · "))}</div></div>
              ${followBtn(r.league, r.id, r.name, "", r.team, true)}</div>`).join("") : `<div class="row small muted">No players found for “${esc(q)}”.</div>`;
        } catch { if (my === seq) out.innerHTML = `<div class="row small muted">Search isn't working right now. Try again in a minute.</div>`; }
      }, 350);
    };
  }
  // After following / unfollowing anywhere: refresh the list (keeps the search box and results).
  function repaintPlayersList() {
    const box = document.getElementById("playersCard");
    if (!box) return;
    const keep = box.querySelector("#plSearch").value, res = box.querySelector("#plResults").innerHTML;
    box.innerHTML = playersCardBody();
    box.querySelector("#plSearch").value = keep; box.querySelector("#plResults").innerHTML = res;
    wirePlayers();
  }

  function notifySection(d) {
    const sw = (id, title, hint) => `<div class="switch-row"><div class="txt"><div>${title}</div>${hint ? `<span class="small muted">${hint}</span>` : ""}</div>
      <label class="switch"><input type="checkbox" id="${id}" ${d[id] ? "checked" : ""} aria-label="${title}"><span></span></label></div>`;
    const minutes = [10, 15, 30, 60, 120].map(m => `<option value="${m}" ${+d.notify_start_minutes === m ? "selected" : ""}>${m < 60 ? m + " min" : m / 60 + " hr"} before</option>`).join("");
    const hours = [5, 6, 7, 8, 9, 10].map(h => `<option value="${h}" ${+d.notify_digest_hour === h ? "selected" : ""}>${h}:00 AM</option>`).join("");
    const preset = alertPreset(d);
    const hourOpts = sel => Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${+sel === h ? "selected" : ""}>${h === 0 ? "Midnight" : h === 12 ? "Noon" : (h % 12) + (h < 12 ? " AM" : " PM")}</option>`).join("");
    return `
      <div class="card" style="padding:14px" id="phoneBox"><div class="small muted">Checking this phone…</div></div>
      <div class="seg wide alert-presets" role="group" aria-label="Which alerts">
        ${[["essentials", "Essentials"], ["everything", "Everything"], ["custom", "Custom"]].map(([k, l]) => `<button type="button" data-preset="${k}" aria-pressed="${preset === k}">${l}</button>`).join("")}
      </div>
      <p class="hint" id="presetHint">${PRESET_HINT[preset]}</p>
      <div class="card quiet-card">
        ${sw("quiet_hours", "🌙 Quiet hours", "Only final scores and the morning summary come through")}
        <div class="switch-row quiet-times ${d.quiet_hours ? "" : "hidden"}" id="quietTimes"><div class="txt"><div>From</div></div>
          <select id="quiet_start" aria-label="Quiet hours start">${hourOpts(d.quiet_start)}</select>
          <span class="muted">to</span>
          <select id="quiet_end" aria-label="Quiet hours end">${hourOpts(d.quiet_end)}</select></div>
      </div>
      <details class="custom-alerts" id="customAlerts" ${preset === "custom" ? "open" : ""}><summary>Choose individual alerts</summary>
      <div class="card">
        ${sw("notify_start", "Game starting soon")}
        <div class="switch-row"><div class="txt"><div>How early</div></div>
          <select id="notify_start_minutes" aria-label="How early">${minutes}</select></div>
        ${sw("notify_scores", "Score updates", "Every score during your teams' games")}
        ${sw("notify_big_plays", "Big plays and close finishes", "Turnovers, 40+ yard plays, home runs, alley-oop dunks, short-handed goals, tight games late")}
        ${sw("notify_final", "Final scores")}
        ${sw("notify_digest", "Morning summary", "Last night's results and today's games")}
        <div class="switch-row"><div class="txt"><div>Summary time</div></div>
          <select id="notify_digest_hour" aria-label="Summary time">${hours}</select></div>
      </div>
      <h3 class="subhead">During games</h3>
      <div class="card">
        ${sw("notify_highlights", "🎬 Highlight clips", "ESPN's video of dunks, goals and big plays, as they're posted")}
        ${sw("notify_milestones", "🔥 Player milestones", "40-point games, triple-doubles, hat tricks, 300-yard passers, no-hitter watch")}
        ${sw("notify_drama", "🔄 Comebacks, overtime and upsets", "Your team rallies from way behind, a game goes to OT, a ranked team is in trouble late")}
        ${sw("notify_periods", "⏸️ Score at each break", "End of each quarter or period, and halftime")}
      </div>
      <h3 class="subhead">Team news</h3>
      <div class="card">
        ${sw("notify_news", "📰 Injuries and roster moves", "ESPN stories about your teams: injuries, trades, signings")}
        ${sw("notify_schedule", "🗓️ Schedule changes", "A game time moves, or a game is postponed")}
        ${sw("notify_standings", "📊 Standings", "Clinched a playoff spot, moved into 1st, new AP Top 25 rank")}
        ${sw("notify_tickets", "🎟️ Ticket price drop", "When cheap seats show up for your teams' games in the next 45 days")}
        <div class="switch-row"><div class="txt"><div>Alert me at or below</div><span class="small muted">Cheapest ticket price</span></div>
          <select id="notify_ticket_price" aria-label="Ticket price">${[25, 40, 50, 75, 100, 150, 200, 300].map(p => `<option value="${p}" ${+d.notify_ticket_price === p ? "selected" : ""}>$${p}</option>`).join("")}</select></div>
      </div>
      <h3 class="subhead">Golf, racing and UFC</h3>
      <div class="card">
        ${sw("notify_events", "⛳🏁🥊 Your golfers, drivers and fighters", "Takes the lead, pole position, race start and results, your fighter's bout and result")}
      </div>
      </details>
      <p class="hint">Alerts go to every phone you've turned notifications on for. Remember to tap Save.</p>`;
  }
  // Alert presets: Essentials (start, finals, close games, morning summary) / Everything / Custom.
  const ALERT_KEYS = ["notify_start", "notify_scores", "notify_big_plays", "notify_final", "notify_digest", "notify_highlights", "notify_milestones",
    "notify_drama", "notify_periods", "notify_news", "notify_schedule", "notify_standings", "notify_tickets", "notify_events"];
  const ESSENTIALS = new Set(["notify_start", "notify_big_plays", "notify_final", "notify_digest"]);
  const PRESET_HINT = {
    essentials: "Game starting soon, close finishes and big plays, final scores, and a morning summary.",
    everything: "Every alert: scores, highlights, milestones, news, schedule changes, standings, ticket drops and more.",
    custom: "Your own mix. Pick below.",
  };
  function alertPreset(d) {
    if (ALERT_KEYS.every(k => !!d[k] === ESSENTIALS.has(k))) return "essentials";
    if (ALERT_KEYS.every(k => !!d[k])) return "everything";
    return "custom";
  }

  function wireNotify(view, d) {
    ["notify_start", "notify_scores", "notify_big_plays", "notify_final", "notify_digest",
     "notify_highlights", "notify_milestones", "notify_drama", "notify_periods", "notify_news",
     "notify_schedule", "notify_standings", "notify_tickets", "notify_events"].forEach(id =>
      view.querySelector("#" + id).onchange = e => d[id] = e.target.checked);
    ["notify_start_minutes", "notify_digest_hour", "notify_ticket_price", "quiet_start", "quiet_end"].forEach(id => view.querySelector("#" + id).onchange = e => d[id] = +e.target.value);
    view.querySelector("#quiet_hours").onchange = e => { d.quiet_hours = e.target.checked; view.querySelector("#quietTimes").classList.toggle("hidden", !e.target.checked); };
    const showPreset = () => {
      const p = alertPreset(d);
      view.querySelectorAll("[data-preset]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.preset === p)));
      view.querySelector("#presetHint").textContent = PRESET_HINT[p];
    };
    view.querySelectorAll("[data-preset]").forEach(b => b.onclick = () => {
      const p = b.dataset.preset;
      if (p !== "custom") for (const k of ALERT_KEYS) { d[k] = p === "everything" || ESSENTIALS.has(k); const cb = view.querySelector("#" + k); if (cb) cb.checked = d[k]; }
      view.querySelector("#customAlerts").open = p === "custom";
      showPreset();
      if (p === "custom") view.querySelectorAll("[data-preset]").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.preset === "custom")));
    });
    ALERT_KEYS.forEach(k => view.querySelector("#" + k).addEventListener("change", showPreset));
    paintPhone();
  }

  async function currentSub() {
    try { const reg = await navigator.serviceWorker.ready; return await reg.pushManager.getSubscription(); }
    catch { return null; }
  }

  async function paintPhone() {
    const box = document.getElementById("phoneBox");
    if (!box) return;
    const msg = (html) => { box.innerHTML = html; };
    if (isIOS && !standalone()) {
      return msg(`<div style="font-weight:600">Add the app to your Home Screen first</div>
        <p class="small muted" style="margin:4px 0 0">On iPhone, notifications only work from the Home Screen app. Tap the Share button, then <strong>Add to Home Screen</strong>, open Sports Digest from there, and come back to this screen.</p>`);
    }
    if (!pushSupported()) return msg(`<div class="small muted">This browser can't show notifications. Try Safari on iPhone (from the Home Screen) or Chrome on Android.</div>`);
    if (Notification.permission === "denied") {
      return msg(`<div style="font-weight:600">Notifications are blocked</div>
        <p class="small muted" style="margin:4px 0 0">${isIOS ? "Open your iPhone's <strong>Settings → Notifications → Sports Digest</strong> and turn on Allow Notifications." : "Allow notifications for this site in your browser's settings, then reload."}</p>`);
    }
    const sub = Notification.permission === "granted" ? await currentSub() : null;
    if (!box.isConnected) return;   // they moved to another tab while we were checking
    if (sub) syncPhone(sub);        // make sure the server still has this phone (it can be cleared by signing out elsewhere)
    if (sub) {
      msg(`<div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
        <div><div style="font-weight:600">🔔 On for this phone</div><span class="small muted">Choose which alerts below.</span></div>
        <button class="btn" id="phoneOff" style="height:40px">Turn off</button></div>
        <button class="btn block" id="phoneTest" style="margin-top:10px">Send a test alert</button>`);
      box.querySelector("#phoneTest").onclick = sendTestAlert;
      box.querySelector("#phoneOff").onclick = async () => { store.set("pushWanted", false); await phoneOff(); paintPhone(); toast("Notifications off for this phone."); };
    } else {
      msg(`<div style="font-weight:600">Get alerts on this phone</div>
        <p class="small muted" style="margin:4px 0 10px">Games starting, scores, big plays and finals for your teams.</p>
        <button class="btn primary block" id="phoneOn">🔔 Turn on notifications</button>`);
      box.querySelector("#phoneOn").onclick = phoneOn;
    }
  }

  function keyBytes(b64) {
    const pad = "=".repeat((4 - b64.length % 4) % 4);
    const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, c => c.charCodeAt(0));
  }

  async function phoneOn() {
    const btn = document.getElementById("phoneOn");
    if (btn) { btn.disabled = true; btn.textContent = "Turning on…"; }
    try {
      const perm = await Notification.requestPermission();      // must come straight from a tap
      if (perm !== "granted") { paintPhone(); return; }
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(CFG.VAPID_PUBLIC_KEY) });
      const j = sub.toJSON();
      const { error } = await sb.from("push_subscriptions").upsert({
        endpoint: j.endpoint, user_id: state.user.id, p256dh: j.keys.p256dh, auth: j.keys.auth,
        user_agent: navigator.userAgent.slice(0, 200),
      });
      if (error) throw error;
      store.set("pushWanted", true); store.set("pushEndpoint", j.endpoint);
      state.pushLost = null; paintPushBanner();
      // If they haven't saved settings yet, the alerts still need a saved account; make sure it exists.
      toast(state.sub ? "Notifications are on for this phone." : "Notifications are on. Tap Start my daily email to finish.");
    } catch (e) {
      toast("Couldn't turn on notifications: " + (e.message || e));
    }
    paintPhone();
  }

  // Re-register this phone with the server if it already has notifications on. The phone can think it's
  // signed up while the server copy was removed (signing out, or a stale sign-up), so check every time.
  async function syncPhone(sub) {
    try {
      if (!PUSH_ON || !state.user || !pushSupported() || Notification.permission !== "granted") return;
      sub = sub || await currentSub();
      if (!sub) return;
      const j = sub.toJSON();
      await sb.from("push_subscriptions").upsert({
        endpoint: j.endpoint, user_id: state.user.id, p256dh: j.keys.p256dh, auth: j.keys.auth,
        user_agent: navigator.userAgent.slice(0, 200),
      });
      if (store.get("pushWanted") !== false) { store.set("pushWanted", true); store.set("pushEndpoint", j.endpoint); }
    } catch { /* not critical */ }
  }

  // Keep alerts on unless they were turned off by hand. iPhones sometimes drop a Home Screen app's
  // notification sign-up (often after the app updates); the server can't tell, because Apple still accepts
  // alerts for the old one and the phone throws them away. So every time the app opens or comes back:
  // if this phone had alerts and lost them, sign it up again (or ask for one tap), and clear the dead sign-up.
  let keepAt = 0, keepBusy = null;
  function keepPhoneOn(force = false) {
    if (keepBusy) return keepBusy;                                  // already checking
    if (!force && Date.now() - keepAt < 5 * 60e3) return Promise.resolve();
    keepBusy = keepPhoneCheck().finally(() => { keepBusy = null; keepAt = Date.now(); });
    return keepBusy;
  }
  // Only a sign-up this phone itself remembers is ever removed (never another phone's on the same account).
  async function dropOldSignup(current) {
    const old = state.pushOldEp;
    if (!old || old === current) return;
    try { await sb.from("push_subscriptions").delete().eq("endpoint", old); state.pushOldEp = null; } catch { /* next time */ }
  }
  async function keepPhoneCheck() {
    if (!PUSH_ON || !state.user || !state.sub || !pushSupported() || (isIOS && !standalone())) return;
    if (store.get("pushWanted") === false) return;                 // turned off by hand: leave it off
    const sub = Notification.permission === "granted" ? await currentSub() : null;
    if (sub) {
      await syncPhone(sub); await dropOldSignup(sub.endpoint);
      // Delivery receipts: the server flags a phone that keeps getting alerts but never shows them.
      // The phone still has a sign-up, but it's dead: swap it for a fresh one.
      let suspect = false;
      try { const { data } = await sb.from("push_subscriptions").select("suspect_at").eq("endpoint", sub.endpoint).maybeSingle(); suspect = !!data?.suspect_at; } catch { /* offline */ }
      if (!suspect) { if (state.pushLost) { state.pushLost = null; state.pushSteps = false; state.pushBack = Date.now(); paintPushBanner(); } return; }
      state.pushOldEp = sub.endpoint;
      try { await sub.unsubscribe(); } catch { /* go on */ }
    }
    // No sign-up on this phone. Did it have one? (This phone remembers, or the server has one from this device.)
    const ua = navigator.userAgent.slice(0, 200), lastEp = store.get("pushEndpoint");
    if (lastEp) state.pushOldEp = lastEp;
    let mine = [];
    try {
      const { data } = await sb.from("push_subscriptions").select("endpoint,user_agent").eq("user_id", state.user.id);
      mine = (data || []).filter(r => r.endpoint === lastEp || r.user_agent === ua);
    } catch { /* offline: go by what the phone remembers */ }
    if (store.get("pushWanted") !== true && !mine.length) return;   // never had alerts here
    let how = "needs-tap";
    if (Notification.permission === "denied") how = "blocked";
    else if (Notification.permission === "granted") {
      try {
        const reg = await navigator.serviceWorker.ready;
        const fresh = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(CFG.VAPID_PUBLIC_KEY) });
        const j = fresh.toJSON();
        const { error } = await sb.from("push_subscriptions").upsert({ endpoint: j.endpoint, user_id: state.user.id, p256dh: j.keys.p256dh, auth: j.keys.auth, user_agent: ua });
        if (error) throw error;
        store.set("pushWanted", true); store.set("pushEndpoint", j.endpoint);
        how = "repaired";
      } catch { /* the phone wants a tap first */ }
    }
    if (how === "repaired") {
      await dropOldSignup(store.get("pushEndpoint"));                 // the old one is dead: stop sending to it
      if (state.pushLost) { state.pushBack = Date.now(); requestTestAlert().catch(() => {}); }   // it was showing a banner: confirm it's fixed
      state.pushLost = null; state.pushSteps = false;
    }
    else state.pushLost = how;
    // Signing out turns this phone's alerts off; signing back in turns them back on (that's not the phone dropping them).
    if (!(how === "repaired" && store.get("pushSignedOut"))) { try { await sb.rpc("log_push_repair", { how }); } catch { /* not critical */ } }
    store.set("pushSignedOut", null);
    paintPushBanner();
  }

  // The Games tab's banner when this phone's alerts got switched off by the phone (not by them).
  //  "needs-tap": the phone dropped them; one tap puts them back.
  //  "blocked":   they're off in the phone's own Settings; tap for the steps, then Check again.
  //  Either way "Keep them off" makes it go away for good (same as Turn off in My Teams).
  //  After they come back on, a short "Alerts are back on" note shows, then fades.
  function paintPushBanner() {
    const box = document.getElementById("pushLost");
    if (!box) return;
    const keep = `<button class="btn link push-keep" type="button" data-pushkeep>Keep them off</button>`;
    if (!state.pushLost) {
      const back = state.pushBack && Date.now() - state.pushBack < 5000;
      box.innerHTML = back ? `<div class="card push-back"><b>🔔 Alerts are back on</b><p class="small">A test alert is on its way to this phone.</p></div>` : "";
      if (back) setTimeout(() => {
        const c = box.querySelector(".push-back");
        if (c) { c.classList.add("fade"); setTimeout(() => { state.pushBack = 0; if (!state.pushLost) box.innerHTML = ""; }, 600); }
      }, Math.max(0, 5000 - (Date.now() - state.pushBack)));
      return;
    }
    const settings = isIOS ? "Settings" : "your browser's settings";
    if (state.pushLost === "blocked" && !state.pushSteps) {
      box.innerHTML = `<div class="card push-lost">
        <button class="push-open" type="button" id="pushSteps"><b>🔕 Alerts are off in your ${isIOS ? "iPhone's Settings" : "browser's settings"}</b><span class="chev" aria-hidden="true">›</span></button>
        <p class="small">Tap to see how to turn them back on.</p>${keep}</div>`;
    } else if (state.pushLost === "blocked") {
      box.innerHTML = `<div class="card push-lost"><b>🔕 Alerts are off in your ${isIOS ? "iPhone's Settings" : "browser's settings"}</b>
        <ol class="push-steps">${isIOS
          ? "<li>Open the <b>Settings</b> app</li><li>Tap <b>Notifications</b></li><li>Tap <b>Sports Digest</b></li><li>Turn on <b>Allow Notifications</b></li>"
          : `<li>Open ${settings} for this site</li><li>Set <b>Notifications</b> to <b>Allow</b></li>`}
          <li>Come back here and tap <b>Check again</b></li></ol>
        <button class="btn primary block" type="button" id="pushCheck">✓ Check again</button>${keep}</div>`;
    } else {
      box.innerHTML = `<div class="card push-lost"><b>🔕 Your phone switched off your alerts</b><p class="small">You didn't turn them off, so let's put them back.</p>
        <button class="btn primary block" type="button" id="pushBack">🔔 Turn alerts back on</button>${keep}</div>`;
    }
    const steps = box.querySelector("#pushSteps");
    if (steps) steps.onclick = () => { state.pushSteps = true; paintPushBanner(); };
    const back = box.querySelector("#pushBack");
    if (back) back.onclick = async () => { back.disabled = true; back.textContent = "Turning on…"; await turnBackOn(); };
    const check = box.querySelector("#pushCheck");
    if (check) check.onclick = async () => {
      if (Notification.permission === "denied") { toast(`Still off. Follow the steps in ${settings}, then tap Check again.`); return; }
      check.disabled = true; check.textContent = "Checking…";
      await turnBackOn();
    };
    const k = box.querySelector("[data-pushkeep]");
    if (k) k.onclick = keepThemOff;
  }

  // Put alerts back on from the banner, then confirm with a test alert.
  async function turnBackOn() {
    await phoneOn();
    const sub = Notification.permission === "granted" ? await currentSub() : null;
    if (!sub) { paintPushBanner(); return; }       // the phone said no; phoneOn already explained
    state.pushLost = null; state.pushSteps = false; state.pushBack = Date.now();
    await dropOldSignup(sub.endpoint);
    paintPushBanner();
    requestTestAlert().catch(() => {});
  }

  // "Keep them off": their choice, so stop asking (same as Turn off in My Teams).
  async function keepThemOff() {
    store.set("pushWanted", false);
    state.pushLost = null; state.pushSteps = false;
    paintPushBanner();
    const ep = store.get("pushEndpoint");
    await phoneOff(true);
    if (ep) { try { await sb.from("push_subscriptions").delete().eq("endpoint", ep); } catch { /* gone already */ } }
    toast("Alerts stay off. Turn them back on anytime in My Teams › Settings › Alerts.");
  }

  // "Send a test alert": the server sends one alert to this account's phones right away.
  async function requestTestAlert() {
    const { data: { session } } = await sb.auth.getSession();
    const r = await fetch(CFG.SUPABASE_URL + "/functions/v1/notify?test=1", {
      method: "POST", headers: { Authorization: "Bearer " + (session?.access_token || ""), apikey: CFG.SUPABASE_ANON_KEY, "Content-Type": "application/json" }, body: "{}",
    });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, ...j };
  }
  async function sendTestAlert() {
    const b = document.getElementById("phoneTest");
    if (b) { b.disabled = true; b.textContent = "Sending…"; }
    try {
      const j = await requestTestAlert();
      if (!j.ok) toast(j.error || "Couldn't send a test alert.");
      else if (!j.sent) toast("No phone is signed up for alerts yet. Tap Turn off, then turn notifications on again.");
      else toast(`Test alert sent${j.phones > 1 ? ` to your ${j.phones} devices` : ""}. It should show up within a few seconds.`);
    } catch { toast("Couldn't send a test alert. Check your connection."); }
    setTimeout(() => { const btn = document.getElementById("phoneTest"); if (btn) { btn.disabled = false; btn.textContent = "Send a test alert"; } }, 5000);
  }

  // quiet = during sign-out/delete: don't complain if anything is already gone.
  async function phoneOff(quiet = false) {
    if (!PUSH_ON || !pushSupported()) return;
    try {
      const sub = await currentSub();
      if (!sub) return;
      await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
      await sub.unsubscribe();
    } catch (e) {
      if (!quiet) toast("Couldn't turn off: " + (e.message || e));
    }
  }
