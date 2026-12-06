// Admin (only app_admins): status, error log, users, stats, invites.
// Part of app.js: edit here, then run `node build.mjs` (see README).
  // ------------------------------------------------------------------ admin
  // Only for accounts in the app_admins table. Hiding the button is just tidiness: the database
  // itself refuses admin_overview() to everyone else, so nobody else can read this information.
  async function checkAdmin() {
    if (!state.sub) return;
    try { const { data } = await sb.rpc("is_admin"); state.isAdmin = data === true; } catch { state.isAdmin = false; }
    const slot = document.getElementById("adminSlot");
    if (slot) slot.innerHTML = adminLink();
    if (state.wantAdmin) { state.wantAdmin = false; if (state.isAdmin) openAdmin(); }
  }
  const adminLink = () => state.isAdmin
    ? `<button class="btn block admin-link" type="button" data-open-admin>${ICON.shield}Admin: status, error log &amp; users</button>` : "";
  function openAdmin(view) {
    if (view) state.admin.view = view;
    state.tab = "admin"; renderApp(); window.scrollTo(0, 0);
  }
  $app.addEventListener("click", e => {
    const b = e.target.closest("[data-open-admin]");
    if (b) { e.preventDefault(); openAdmin(b.dataset.openAdmin || null); }
  });

  const CHECK_INFO = {
    watcher: ["Game alerts", "The every-minute job that sends score and game notifications"],
    espn: ["ESPN scores", "Where all scores, schedules and news come from"],
    teams: ["Team lists", "The team picker in My Teams"],
    site: ["App website", "This app on GitHub Pages"],
    email: ["Daily email", "The morning email from GitHub"],
  };
  const SOURCE_NAME = { watchdog: "Watchdog", watcher: "Game alerts", email: "Daily email", admin: "Admin action" };
  const LEVEL_NAME = { error: "Problem", warn: "Warning", ok: "OK", info: "Info" };
  const when = d => d ? new Date(d).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
  const isProblem = l => l.level === "error" || l.level === "warn";

  async function loadAdmin() {
    const a = state.admin;
    if (a.loading) return;
    a.loading = true; a.err = "";
    const r = document.getElementById("refresh"); if (r) r.classList.add("spin");
    try {
      const { data, error } = await sb.rpc("admin_overview", { log_limit: 500 });
      if (error) throw error;
      a.data = data; a.at = Date.now();
    } catch (e) {
      a.err = /not allowed|permission/i.test(e.message || "") ? "This account isn't an admin." : (e.message || "Couldn't load.");
    }
    a.loading = false;
    if (state.tab === "admin") paintAdmin();
  }

  function renderAdmin() {
    const a = state.admin;
    document.getElementById("view").innerHTML = `
      <header class="top brand-head">
        <div><div class="kicker">Only you can see this</div><h1>Admin</h1></div>
        <button class="icon-btn" id="refresh" aria-label="Refresh">${ICON.refresh}</button>
      </header>
      <button class="btn link back" type="button" id="admBack">‹ My Teams</button>
      <div class="seg wide" role="group" aria-label="Admin section">
        ${[["status", "Status"], ["stats", "Stats"], ["log", "Log"], ["users", "Users"], ["invites", "Invites"]].map(([k, l]) =>
          `<button data-av="${k}" aria-pressed="${a.view === k}">${l}</button>`).join("")}
      </div>
      <div id="adm"><div class="empty">Loading…</div></div>`;
    document.querySelectorAll("[data-av]").forEach(b => b.onclick = () => { a.view = b.dataset.av; renderAdmin(); });
    document.getElementById("refresh").onclick = () => { a.stats = null; a.invites = null; loadAdmin(); };
    document.getElementById("admBack").onclick = () => { state.tab = "teams"; store.set("tab", "teams"); renderApp(); window.scrollTo(0, 0); };
    if (a.data) paintAdmin();
    if (!a.data || Date.now() - a.at > 60e3) loadAdmin();
  }

  function paintAdmin() {
    const a = state.admin, box = document.getElementById("adm");
    if (!box) return;
    const r = document.getElementById("refresh"); if (r) r.classList.toggle("spin", a.loading);
    if (!a.data) { box.innerHTML = `<div class="empty">${a.err ? esc(a.err) : "Loading…"}</div>`; return; }
    const err = a.err ? `<p class="notice">Couldn't refresh: ${esc(a.err)}</p>` : "";
    if (a.view === "stats" || a.view === "invites") return paintAdminExtra(box, err);
    box.innerHTML = err + (a.view === "log" ? adminLog() : a.view === "users" ? adminUsers() : adminStatus());
    if (a.view === "log") {
      box.querySelectorAll("[data-lf]").forEach(b => b.onclick = () => { a.filter = b.dataset.lf; paintAdmin(); });
      box.querySelector("#admCopy").onclick = copyReport;
      box.querySelector("#admCsv").onclick = downloadCsv;
    }
    if (a.view === "users") {
      const q = box.querySelector("#admQ");
      q.oninput = () => { a.q = q.value; paintUsers(); };
      paintUsers();
    }
  }

  function adminStatus() {
    const d = state.admin.data, now = Date.now();
    const checks = Object.keys(CHECK_INFO).map(k => {
      const c = (d.checks || []).find(x => x.key === k);
      return { key: k, at: c && c.at, st: (c && c.state) || null };
    });
    const bad = checks.filter(c => c.st && c.st.fails > 0);
    const day = (d.log || []).filter(l => now - Date.parse(l.at) < 864e5);
    const users = d.users || [];
    const lastRun = checks.map(c => Date.parse(c.at || 0)).reduce((m, x) => Math.max(m, x), 0);
    return `
      <div class="adm-banner ${bad.length ? "bad" : "good"}">
        <b>${bad.length ? `${bad.length} thing${bad.length > 1 ? "s" : ""} not working` : "Everything is working"}</b>
        <span class="small">Watchdog last checked ${lastRun ? ago(lastRun) : "—"}${lastRun && now - lastRun > 25 * 60e3 ? " — that's late; the watchdog itself may be stuck." : ""}</span>
      </div>
      <div class="card">${checks.map(c => {
        const [name, what] = CHECK_INFO[c.key];
        const failing = c.st && c.st.fails > 0;
        return `<div class="adm-check">
          <span class="dot ${!c.st ? "info" : failing ? "error" : "ok"}" aria-hidden="true"></span>
          <div class="txt"><div><b>${esc(name)}</b> <span class="small muted">${!c.st ? "not checked yet" : failing ? `failing since ${when(c.st.since)}` : "working"}</span></div>
            <div class="small muted">${failing ? esc(c.st.detail || "") : esc(what)}</div></div>
        </div>`;
      }).join("")}</div>
      <div class="adm-stats">
        <div><b>${users.length}</b><span>accounts</span></div>
        <div><b>${users.filter(u => u.email_on).length}</b><span>get the email</span></div>
        <div><b>${users.reduce((n, u) => n + (+u.devices || 0), 0)}</b><span>phones / browsers with alerts</span></div>
        <div><b>${day.filter(isProblem).length}</b><span>problems in 24h</span></div>
      </div>
      <h2>Latest log entries</h2>
      ${logRows((d.log || []).slice(0, 5)) || `<div class="empty">Nothing logged yet.</div>`}
      <button class="btn block" type="button" data-open-admin="log">See the full error log</button>`;
  }

  const LOG_FILTERS = [["all", "All"], ["problems", "Problems"], ["email", "Daily email"], ["watcher", "Game alerts"], ["watchdog", "Watchdog"], ["admin", "Admin actions"]];
  function filteredLog() {
    const f = state.admin.filter, log = state.admin.data.log || [];
    return f === "all" ? log : f === "problems" ? log.filter(isProblem) : log.filter(l => l.source === f);
  }
  function logRows(rows) {
    return rows.length ? `<div class="card adm-log">${rows.map(l => `
      <details class="adm-row">
        <summary><span class="dot ${esc(l.level)}" aria-hidden="true"></span>
          <span class="txt"><span class="t">${esc(l.title)}</span>
          <span class="small muted">${when(l.at)} · ${esc(SOURCE_NAME[l.source] || l.source)} · ${esc(LEVEL_NAME[l.level] || l.level)}</span></span></summary>
        ${l.detail ? `<pre>${esc(l.detail)}</pre>` : `<p class="small muted">No extra details.</p>`}
      </details>`).join("")}</div>` : "";
  }
  function adminLog() {
    const rows = filteredLog();
    return `
      <div class="chips adm-filters">${LOG_FILTERS.map(([k, l]) =>
        `<button type="button" class="fchip" data-lf="${k}" aria-pressed="${state.admin.filter === k}">${l}</button>`).join("")}</div>
      <div class="adm-actions">
        <button class="btn" type="button" id="admCopy">Copy report</button>
        <button class="btn" type="button" id="admCsv">Download CSV</button>
      </div>
      <p class="small muted">${rows.length} entr${rows.length === 1 ? "y" : "ies"}. Tap one for details. Kept for 90 days.</p>
      ${logRows(rows) || `<div class="empty">Nothing here${state.admin.filter === "problems" ? " — no problems logged" : ""}.</div>`}`;
  }
  function reportText() {
    const rows = filteredLog();
    const head = `Sports Digest error log (${LOG_FILTERS.find(f => f[0] === state.admin.filter)[1]}), ${rows.length} entries, made ${new Date().toLocaleString()}`;
    return [head, "", ...rows.map(l => `${new Date(l.at).toLocaleString()}  [${(LEVEL_NAME[l.level] || l.level).toUpperCase()}]  ${SOURCE_NAME[l.source] || l.source}: ${l.title}${l.detail ? "\n    " + l.detail.replace(/\n/g, "\n    ") : ""}`)].join("\n");
  }
  async function copyReport() {
    const text = reportText();
    try { await navigator.clipboard.writeText(text); toast("Report copied"); }
    catch {
      const t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select();
      try { document.execCommand("copy"); toast("Report copied"); } catch { toast("Couldn't copy"); }
      t.remove();
    }
  }
  function downloadCsv() {
    const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = ["time,source,level,title,detail", ...filteredLog().map(l => [l.at, l.source, l.level, l.title, l.detail].map(q).join(","))].join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: `sports-digest-log-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function adminUsers() {
    return `<input id="admQ" type="search" placeholder="🔍 Search by email, name or team" value="${esc(state.admin.q)}" autocomplete="off">
      <div id="admUsers"></div>`;
  }
  function paintUsers() {
    const el = document.getElementById("admUsers");
    if (!el) return;
    const q = state.admin.q.trim().toLowerCase();
    const all = state.admin.data.users || [];
    const list = q ? all.filter(u => [u.email, u.name, ...(u.favorite_teams || [])].some(x => String(x || "").toLowerCase().includes(q))) : all;
    const lname = k => (LEAGUES.find(l => l.key === k) || { name: k }).name;
    el.innerHTML = `<p class="small muted">${list.length} of ${all.length} account${all.length === 1 ? "" : "s"}, newest first.</p>` + (list.map(u => {
      const favs = u.favorite_teams || [], setUp = u.leagues != null;
      return `<div class="card adm-user">
        <div class="au-top"><b>${esc(u.name || u.email)}</b>
          ${u.admin ? `<span class="atag good">admin</span>` : ""}
          ${!u.confirmed ? `<span class="atag warn">email not confirmed</span>` : ""}
          ${!setUp ? `<span class="atag">hasn't finished setup</span>` : ""}</div>
        ${u.name ? `<div class="small muted">${esc(u.email)}</div>` : ""}
        <div class="au-meta small">
          <span>Joined ${when(u.created_at)}</span>
          <span>Last sign-in ${u.last_sign_in_at ? ago(Date.parse(u.last_sign_in_at)) : "never"}</span>
          <span>📧 ${!setUp ? "—" : u.email_on ? "Daily email on" : "Daily email off"}</span>
          <span>🔔 ${+u.devices || 0} device${+u.devices === 1 ? "" : "s"}${u.last_push ? `, last alert ${ago(Date.parse(u.last_push))}` : ""}</span>
          <span>💬 ${+u.groups || 0} chat group${+u.groups === 1 ? "" : "s"}</span>
        </div>
        ${setUp ? `<details class="au-more"><summary>${favs.length} favorite${favs.length === 1 ? "" : "s"} · ${(u.leagues || []).length} league${(u.leagues || []).length === 1 ? "" : "s"}</summary>
          <p class="small"><b>Favorites:</b> ${favs.length ? favs.map(esc).join(", ") : "none"}</p>
          <p class="small"><b>Leagues:</b> ${(u.leagues || []).map(k => esc(lname(k))).join(", ") || "none"}</p></details>` : ""}
        ${u.admin || u.id === state.user.id ? "" : `<details class="au-del"><summary>Delete account…</summary>
          <p class="small">This permanently deletes <b>${esc(u.email)}</b>: their sign-in, settings, daily email and phone alerts. It can't be undone.
          Their chat messages stay (shown as "Former member"), and any chat group they own is handed to another member.</p>
          <input type="email" data-del-confirm="${esc(u.id)}" placeholder="Type ${esc(u.email)} to confirm" autocomplete="off" autocapitalize="off" spellcheck="false">
          <button class="btn danger block" type="button" data-del="${esc(u.id)}" data-del-email="${esc(u.email)}" disabled>Delete this account</button></details>`}
      </div>`;
    }).join("") || `<div class="empty">No one matches “${esc(q)}”.</div>`);
    el.querySelectorAll("[data-del-confirm]").forEach(inp => inp.oninput = () => {
      const b = el.querySelector(`[data-del="${inp.dataset.delConfirm}"]`);
      b.disabled = inp.value.trim().toLowerCase() !== b.dataset.delEmail.toLowerCase();
    });
    el.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
      const inp = el.querySelector(`[data-del-confirm="${b.dataset.del}"]`);
      b.disabled = true; b.textContent = "Deleting…";
      const { data, error } = await sb.rpc("admin_delete_user", { target: b.dataset.del, confirm_email: inp.value });
      if (error) { toast(error.message || "Couldn't delete"); b.textContent = "Delete this account"; b.disabled = false; return; }
      const a = state.admin;
      a.data.users = a.data.users.filter(u => u.id !== b.dataset.del);
      toast(`Deleted ${data && data.deleted || b.dataset.delEmail}`);
      paintUsers();
      a.at = 0; loadAdmin();           // refresh counts and the log entry
    });
  }


  // ------------------------------------------------------------ admin: stats + invites
  async function paintAdminExtra(box, err) {
    const a = state.admin;
    const r = document.getElementById("refresh"); if (r) r.classList.toggle("spin", a.loading);
    if (a.view === "stats") {
      if (!a.stats || Date.now() - a.statsAt > 60e3) {
        if (!a.stats) box.innerHTML = `<div class="empty">Loading…</div>`;
        const { data, error } = await sb.rpc("admin_stats");
        if (error) { box.innerHTML = `<div class="empty">Couldn't load stats: ${esc(error.message)}</div>`; return; }
        a.stats = data; a.statsAt = Date.now();
        if (state.tab !== "admin" || a.view !== "stats") return;
      }
      box.innerHTML = err + adminStatsHtml(a.stats);
    } else {
      if (!a.invites) {
        box.innerHTML = `<div class="empty">Loading…</div>`;
        const { data, error } = await sb.rpc("admin_invites", { action: "list", payload: {} });
        if (error) { box.innerHTML = `<div class="empty">Couldn't load invites: ${esc(error.message)}</div>`; return; }
        a.invites = data;
        if (state.tab !== "admin" || a.view !== "invites") return;
      }
      box.innerHTML = err + adminInvitesHtml();
      wireInvites(box);
    }
  }
  const KIND_NAME = { score: "Score updates", final: "Finals", start: "Starting soon", big: "Big plays", close: "Close finishes", digest: "Morning summary",
    highlight: "Highlights", milestone: "Milestones", drama: "Comebacks / OT / upsets", period: "Period scores", news: "Team news", schedule: "Schedule changes",
    standings: "Standings", tickets: "Ticket drops", event: "Golf / racing / UFC", chat: "Chat messages" };
  function adminStatsHtml(st) {
    const tile = (n, label) => `<div><b>${n ?? 0}</b><span>${label}</span></div>`;
    const bar = (rows, total) => rows.map(([label, n]) => `<div class="bar-row"><span class="bl">${esc(label)}</span><span class="bt"><span style="width:${Math.max(3, Math.round(100 * n / Math.max(1, total)))}%"></span></span><span class="bn">${n}</span></div>`).join("");
    const kinds = Object.entries(st.alerts7 || {}).sort((a, b) => b[1] - a[1]);
    const kindsTotal = kinds.reduce((t, [, n]) => t + n, 0);
    const daily = st.alerts_daily || [];
    const maxDay = Math.max(1, ...daily.map(x => x.sent));
    const lg = Object.entries(st.leagues || {}).sort((a, b) => b[1] - a[1]);
    const fmtDay = d => new Date(d + "T12:00:00").toLocaleDateString([], { month: "short", day: "numeric" });
    return `
      <h2>People</h2>
      <div class="adm-stats">${tile(st.accounts, "accounts")}${tile(st.active7, "signed in, last 7 days")}${tile(st.active30, "signed in, last 30 days")}${tile(st.new30, "new in 30 days")}</div>
      <h2>Alerts</h2>
      <div class="adm-stats">${tile(st.devices, "phones / browsers with alerts")}${tile(st.pushed7, "people alerted this week")}${tile(kindsTotal, "alerts sent, last 7 days")}${tile(st.chat_msgs7, "chat messages this week")}</div>
      ${daily.length ? `<div class="card spark-card"><div class="small muted">Alerts per day (last 14 days)</div><div class="spark">${daily.map(x => `<span title="${esc(fmtDay(x.day))}: ${x.sent}" style="height:${Math.max(4, Math.round(100 * x.sent / maxDay))}%"></span>`).join("")}</div>
        <div class="spark-lab small muted"><span>${esc(fmtDay(daily[0].day))}</span><span>${esc(fmtDay(daily[daily.length - 1].day))}</span></div></div>` : ""}
      <div class="card bars">${kinds.length ? bar(kinds.map(([k, n]) => [KIND_NAME[k] || k, n]), kinds[0][1]) : `<div class="small muted">No alerts counted yet. Counting started Nov 7.</div>`}</div>
      <h2>Email</h2>
      <div class="adm-stats">${tile(st.email_on, "get email")}${tile((st.email_freq || {}).weekly || 0, "weekly only")}${tile((st.email_freq || {}).both || 0, "daily + weekly")}${tile((st.email_styles || {}).compact || 0, "compact style")}</div>
      <div class="card">${(st.emails || []).length ? st.emails.map(e => `<div class="row small"><span class="dot ${esc(e.level)}"></span> ${esc(new Date(e.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))} · ${esc(e.title)}</div>`).join("")
        : `<div class="row small muted">No email runs reported yet. The first one shows up after tomorrow morning's email.</div>`}
        <div class="row small muted">Open rates aren't tracked: that needs tracking pixels, which many mail apps block and which would track your users.</div></div>
      <h2>What people follow</h2>
      <div class="card bars">${bar(lg.map(([k, n]) => [(LEAGUE[k] || { name: k }).name, n]), (lg[0] || [0, 1])[1])}</div>
      <div class="card bars">${bar((st.teams || []).map(x => [x.team, x.fans]), ((st.teams || [])[0] || { fans: 1 }).fans)}</div>`;
  }
  function adminInvitesHtml() {
    const s = state.sub, list = state.admin.invites || [];
    const link = c => `${location.origin}${location.pathname}#invite=${c}`;
    return `
      <h2>New invite link</h2>
      <div class="card inv-new">
        <p class="small">Anyone who opens the link gets a sign-up screen with these teams already picked. They can change them before saving.</p>
        <input id="invNote" maxlength="80" placeholder="Note they'll see (optional), e.g. “Join our Vikings chat!”">
        <div class="small muted" style="margin:8px 0 4px">Suggested teams (from your favorites)</div>
        <div class="inv-teams">${(s.favorite_teams || []).map((f, i) => `<label class="inv-team"><input type="checkbox" data-inv-team="${i}" checked> ${esc(f)}</label>`).join("") || `<span class="small muted">You have no favorites yet.</span>`}</div>
        <button class="btn primary block" type="button" id="invMake">Create invite link</button>
      </div>
      <h2>Your invite links</h2>
      ${list.length ? `<div class="card">${list.map(i => `<div class="row inv-row ${i.active ? "" : "off"}">
          <div class="inv-main"><div><b>${esc(i.note || "Invite")}</b> ${i.active ? "" : `<span class="atag">turned off</span>`}</div>
            <div class="small muted">${i.uses} sign-up${i.uses === 1 ? "" : "s"} · made ${esc(new Date(i.created_at).toLocaleDateString([], { month: "short", day: "numeric" }))} · ${esc((i.favorite_teams || []).slice(0, 4).join(", ") || "no teams")}${(i.favorite_teams || []).length > 4 ? "…" : ""}</div></div>
          ${i.active ? `<div class="inv-btns"><button class="btn" type="button" data-inv-share="${esc(link(i.code))}">Share</button><button class="btn link small" type="button" data-inv-off="${esc(i.code)}">Turn off</button></div>` : ""}
        </div>`).join("")}</div>` : `<div class="empty">No invite links yet.</div>`}`;
  }
  function wireInvites(box) {
    const a = state.admin, s = state.sub;
    const mk = box.querySelector("#invMake");
    if (mk) mk.onclick = async () => {
      mk.disabled = true;
      const favorite_teams = [...box.querySelectorAll("[data-inv-team]")].filter(c => c.checked).map(c => s.favorite_teams[+c.dataset.invTeam]);
      const { data, error } = await sb.rpc("admin_invites", { action: "create", payload: { note: box.querySelector("#invNote").value.trim(), favorite_teams, leagues: s.leagues } });
      mk.disabled = false;
      if (error) { toast("Couldn't create: " + error.message); return; }
      a.invites = data; paintAdmin();
      const code = data[0] && data[0].code;
      if (code) shareInvite(`${location.origin}${location.pathname}#invite=${code}`);
    };
    box.querySelectorAll("[data-inv-share]").forEach(b => b.onclick = () => shareInvite(b.dataset.invShare));
    box.querySelectorAll("[data-inv-off]").forEach(b => b.onclick = async () => {
      const { data, error } = await sb.rpc("admin_invites", { action: "disable", payload: { code: b.dataset.invOff } });
      if (error) { toast("Couldn't turn off: " + error.message); return; }
      a.invites = data; paintAdmin(); toast("Invite link turned off");
    });
  }
  async function shareInvite(url) {
    if (navigator.share) { try { await navigator.share({ title: "Join me on Sports Digest", text: "Scores and alerts for our teams:", url }); return; } catch (e) { if (e && e.name === "AbortError") return; } }
    try { await navigator.clipboard.writeText(url); toast("Invite link copied"); } catch { toast(url); }
  }
