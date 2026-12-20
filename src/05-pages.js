// Team pages and game pages (stats / preview).
// Part of app.js: edit here, then run `node build.mjs` (see README).
  // ------------------------------------------------------------ team pages
  // Tap a team (Schedule tab, standings) for its record, next games, results, injuries, news and roster.
  state.teamPages = {};
  // Going back from a game or team page puts you where you were on the screen. The page behind may
  // still be loading, so keep trying for a couple of seconds until it's tall enough (stop if you scroll).
  // Header: hide while scrolling down, show again on any scroll up (and near the top of the page).
  (() => {
    let last = window.scrollY, ticking = false;
    const set = (cls, on) => document.body.classList.toggle(cls, on);
    // Games tab: once you're past the big header, it comes back as a compact one (date, Pick'em and refresh
    // on one row; days and filters on the next). The space it gave up is kept as margin so nothing jumps.
    const compact = y => {
      const sh = document.querySelector("#view .sticky-head.can-compact");
      if (!sh) return null;
      if (!sh.classList.contains("compact")) sh.dataset.full = sh.offsetHeight;
      // Switch once the page has scrolled far enough that the compact header ends where the content starts.
      const full = +sh.dataset.full, want = y > full - (+sh.dataset.ch || 104);
      if (want !== sh.classList.contains("compact")) {
        sh.classList.toggle("compact", want);
        if (want) sh.dataset.ch = sh.offsetHeight;
        sh.style.marginBottom = want ? Math.max(0, full - sh.offsetHeight) + "px" : "";
      }
      return full;
    };
    const tick = () => {
        const y = Math.max(0, window.scrollY);
        const full = compact(y);
        const cur = (document.querySelector("#view .sticky-head, #view header.top") || {}).offsetHeight || 80;
        const h = full || cur;
        set("scrolled", y > 4);
        document.documentElement.style.setProperty("--head-h", cur + "px");   // sticky team names sit just below it
        if (y < h) set("hdr-hide", false);
        else if (y > last + 6) set("hdr-hide", true);
        else if (y < last - 6) set("hdr-hide", false);
        if (Math.abs(y - last) > 6 || y < h) last = y;
    };
    refreshHead = tick;
    window.addEventListener("scroll", () => {
      if (ticking) return; ticking = true;
      requestAnimationFrame(() => { ticking = false; tick(); });
    }, { passive: true });
    // Tapping in the header area while it's hidden can't hit anything; new pages start with it showing.
    showHeader = () => { document.body.classList.remove("hdr-hide"); last = window.scrollY; };
  })();
  // Tap a pinned league/team name partway through its section: jump back to the top of that section
  // (instead of closing it or opening the team page; those still work when it isn't pinned).
  document.addEventListener("click", e => {
    const head = e.target.closest(".sched-card > .card-head, .league-sec[open] > summary.card-head");
    if (!head) return;
    const sec = head.parentElement;
    if (sec.getBoundingClientRect().top > head.getBoundingClientRect().top - 2) return;   // not pinned
    e.preventDefault(); e.stopPropagation();
    const bar = document.querySelector("#view .sticky-head, #view header.top:not(.static)");
    const off = (bar ? bar.offsetHeight : 0) + 8;   // scrolling up brings the header back, so leave room for it
    window.scrollTo({ top: Math.max(0, window.scrollY + sec.getBoundingClientRect().top - off), behavior: "smooth" });
  }, true);
  function restoreScroll(y) {
    if (!y) { window.scrollTo(0, 0); return; }
    let tries = 0, stop = false;
    const quit = () => { stop = true; };
    window.addEventListener("touchstart", quit, { once: true, passive: true });
    window.addEventListener("wheel", quit, { once: true, passive: true });
    const go = () => {
      if (stop) return;
      window.scrollTo(0, y); showHeader();   // coming back: header showing, so Back/refresh are right there
      if (Math.abs(window.scrollY - y) > 2 && ++tries < 25) setTimeout(go, 100);
      else { window.removeEventListener("touchstart", quit); window.removeEventListener("wheel", quit); }
    };
    requestAnimationFrame(go);
  }
  function openTeam(key) {
    const [league, id] = key.split(":");
    if (!LEAGUE[league] || !id) return;
    const fromPickem = state.tab === "chat" && state.chat.thread === "pickem";
    const again = state.tab === "team";
    state.teamView = { league, id, from: again ? (state.teamView || {}).from : state.tab,
      y: again ? (state.teamView || {}).y : window.scrollY,
      pickem: state.tab === "team" ? !!(state.teamView || {}).pickem : fromPickem };   // from Pick'em: skip "Upcoming"
    state.teamFull = {};   // "Show all" starts folded for each team
    state.tab = "team"; renderApp(); window.scrollTo(0, 0);
  }
  $app.addEventListener("click", e => {
    const t = e.target.closest("[data-team]");
    if (t && !e.target.closest("a")) { e.preventDefault(); openTeam(t.dataset.team); }
  });
  async function loadTeamPage(force) {
    const v = state.teamView, key = `${v.league}:${v.id}`, cur = state.teamPages[key];
    if (cur && (cur.loading || (!force && Date.now() - cur.at < 5 * 60e3))) return;
    state.teamPages[key] = { ...(cur || {}), loading: true };
    const r = document.getElementById("refresh"); if (r) r.classList.add("spin");
    try {
      const data = await getJSON(`${FN()}/teams?league=${encodeURIComponent(v.league)}&team=${encodeURIComponent(v.id)}`);
      if (data.error) throw new Error(data.error);
      state.teamPages[key] = { at: Date.now(), data };
    } catch (err) { state.teamPages[key] = { ...(cur || {}), at: Date.now(), err: String(err.message || err) }; }
    if (state.tab === "team" && state.teamView && `${state.teamView.league}:${state.teamView.id}` === key) paintTeamPage();
  }
  function renderTeamPage() {
    document.getElementById("view").innerHTML = `
      <header class="top sticky-top brand-head">
        <div><button class="btn link back" type="button" id="teamBack">‹ Back</button></div>
        <button class="icon-btn" id="refresh" aria-label="Refresh">${ICON.refresh}</button>
      </header>
      <div id="teamPage"><div class="empty">Loading team…</div></div>`;
    document.getElementById("teamBack").onclick = () => { state.tab = state.teamView.from || "sched"; renderApp(); restoreScroll(state.teamView.y); };
    document.getElementById("refresh").onclick = () => loadTeamPage(true);
    paintTeamPage();
    loadTeamPage(false);
  }
  // Team page sections fold open/closed with a tap. Defaults: games and injuries open; news, roster and positions closed.
  const SEC_DEFAULT = { upcoming: true, recent: true, injuries: true, news: false, roster: false, "g-players-away": false, "g-players-home": false };
  const secOpen = k => { const m = store.get("teamSecs") || {}; return k in m ? !!m[k] : k.startsWith("pos:") ? false : SEC_DEFAULT[k] !== false; };
  const sec = (k, title, count, body) => `<details class="card tp-sec" data-sec="${k}" ${secOpen(k) ? "open" : ""}>
      <summary class="card-head"><span>${esc(title)}</span><span class="small">${count || ""} <span class="chev">▾</span></span></summary>${body}</details>`;
  function paintTeamPage() {
    const box = document.getElementById("teamPage");
    if (!box) return;
    const v = state.teamView, page = state.teamPages[`${v.league}:${v.id}`] || {};
    const r = document.getElementById("refresh"); if (r) r.classList.toggle("spin", !!page.loading);
    if (!page.data || !page.data.team) { box.innerHTML = `<div class="empty">${page.err || (page.data && !page.data.team) ? "Couldn't load this team. Tap ↻ to try again." : "Loading team…"}</div>`; return; }
    const d = page.data, t = d.team, s = state.sub;
    const fav = [t.name, t.short, t.abbr].some(n => n && favSet().has(n.toLowerCase()));
    const day = iso => new Intl.DateTimeFormat("en-US", { timeZone: s.timezone, weekday: "short", month: "short", day: "numeric" }).format(new Date(iso));
    const opp = g => `${g.home ? "vs" : "@"} ${g.opp.rank ? "#" + g.opp.rank + " " : ""}${esc(g.opp.name)}`;
    const gameRow = g => `<div class="row tp-game tap-game" data-game="${esc(v.league)}:${esc(g.id)}">
        ${g.opp.logo ? `<img class="logo" src="${esc(g.opp.logo)}" alt="" loading="lazy">` : ""}
        <div class="tp-main"><div><strong>${opp(g)}</strong></div>
          <div class="small muted">${g.date ? esc(day(g.date)) : "Date TBD"} · ${!g.date ? "" : g.state === "in" ? `<span class="live">● ${esc(g.detail)}</span>` : g.state === "post" ? esc(g.detail || "Final") : esc(timeIn(new Date(g.date), s.timezone))}${g.tv ? " · " + esc(g.tv) : ""}</div></div>
        ${g.result ? `<span class="tp-res ${g.result === "W" ? "w" : g.result === "L" ? "l" : ""}">${g.result} ${esc(g.score)}</span>` : g.state === "in" ? `<span class="tp-res">${esc(g.score)}</span>`
          : g.tickets ? `<a class="pill ticket" href="${esc(g.tickets.link)}" target="_blank" rel="noopener">🎟 $${Math.round(g.tickets.price)}</a>` : ""}
      </div>`;
    // 6 games, then "Show all" for the rest of the season.
    const full = state.teamFull || (state.teamFull = {});
    const gameList = (k, list, word) => {
      const open = !!full[k], shown = open ? list : list.slice(0, 6);
      return shown.map(gameRow).join("") + (list.length > 6
        ? `<div class="more"><button type="button" class="btn link" data-tpfull="${k}">${open ? "Show fewer" : `Show all ${list.length} ${word} games`}</button></div>` : "");
    };
    const injClass = st => /out|reserve/i.test(st) ? "out" : /doubt/i.test(st) ? "doubt" : "q";
    box.innerHTML = `
      <section class="tp-hero" style="--team:${esc(t.color || "var(--accent)")}">
        ${t.logo ? `<img src="${esc(t.logo)}" alt="" class="tp-logo">` : ""}
        <div class="tp-id"><div class="kicker">${esc(LEAGUE[v.league].name)}</div><h1>${esc(t.name)}</h1>
          <div class="small">${[t.record && `Record ${esc(t.record)}`, esc(t.standing), esc(t.conference || "")].filter(Boolean).join(" · ")}</div>
          ${t.coach ? `<div class="small muted">Coach: ${esc(t.coach)}</div>` : ""}</div>
      </section>
      <div class="tp-actions">
        ${fav ? `<span class="small muted">★ One of your teams</span>` : `<button type="button" class="btn" id="tpFav">☆ Add to my teams</button>`}
        ${t.link ? `<a class="btn" href="${esc(t.link)}" target="_blank" rel="noopener">ESPN team page</a>` : ""}
      </div>
      ${v.pickem ? "" : sec("upcoming", "Upcoming", d.upcoming.length, d.upcoming.length ? gameList("upcoming", d.upcoming, "upcoming") : `<div class="row muted">No upcoming games scheduled.</div>`)}
      ${sec("recent", "Past games", d.recent.length, d.recent.length ? gameList("recent", d.recent, "past") : `<div class="row muted">No games yet this season.</div>`)}
      ${sec("injuries", "Injuries", d.injuries.length, d.injuries.length ? d.injuries.map(p => `<div class="row tp-inj"><span>${playerLink(v.league, p.id ? { id: p.id, displayName: p.name } : null, p.name)} <span class="small muted">${esc(p.pos)}</span></span><span class="inj ${injClass(p.status)}">${esc(p.status)}</span></div>`).join("")
          : `<div class="row muted">No injuries reported.</div>`)}
      ${d.news.length ? sec("news", "News", d.news.length, d.news.map(n => `<a class="row tp-news" href="${esc(n.link)}" target="_blank" rel="noopener"><div><strong>${esc(n.headline)}</strong>${n.description ? `<div class="small muted">${esc(n.description.slice(0, 140))}</div>` : ""}</div></a>`).join("")) : ""}
      ${sec("roster", "Roster", d.roster.reduce((n, g) => n + g.players.length, 0), d.roster.length ? d.roster.map(g => `<details class="tp-roster" data-sec="pos:${esc(g.name)}" ${secOpen("pos:" + g.name) ? "open" : ""}><summary>${esc(g.name)} <span class="small muted">${g.players.length}</span></summary>
          ${g.players.map(p => `<div class="row tp-player"><span class="num">${esc(p.jersey || "")}</span><span class="nm">${playerLink(v.league, p.id ? { id: p.id, displayName: p.name } : null, p.name)}</span><span class="small muted">${esc(p.pos)}</span>${p.status ? `<span class="inj ${injClass(p.status)}">${esc(p.status)}</span>` : ""}${p.id ? followBtn(v.league, p.id, p.name, v.id, (d.team || {}).name || "") : ""}</div>`).join("")}</details>`).join("")
          : `<div class="row muted">Roster not available.</div>`)}`;
    box.querySelectorAll("[data-tpfull]").forEach(b => b.onclick = () => { full[b.dataset.tpfull] = !full[b.dataset.tpfull]; const y = window.scrollY; paintTeamPage(); window.scrollTo(0, y); });
    // Remember which sections are open or closed (this phone only).
    box.querySelectorAll("details[data-sec]").forEach(dt => dt.addEventListener("toggle", () => {
      const m = { ...(store.get("teamSecs") || {}) }; m[dt.dataset.sec] = dt.open; store.set("teamSecs", m);
    }));
    const fb = document.getElementById("tpFav");
    if (fb) fb.onclick = async () => {
      fb.disabled = true;
      const favorite_teams = [...new Set([...(s.favorite_teams || []), t.name])];
      const leagues = s.leagues.includes(v.league) ? s.leagues : LEAGUES.map(l => l.key).filter(k => k === v.league || s.leagues.includes(k));
      const { data, error } = await sb.from("subscribers").update({ favorite_teams, leagues }).eq("id", state.user.id).select().single();
      if (error) { fb.disabled = false; toast("Couldn't add: " + error.message); return; }
      state.sub = data; state.draft = { ...DEFAULTS, ...data };
      state.sched.mine = null; state.sched.at = 0; state.days = {};
      toast(`${t.short || t.name} added to your teams`);
      paintTeamPage();
    };
  }

  // ------------------------------------------------------------ game page (tap a game)
  // ESPN's game summary: score by period, top performers, scoring plays, team stats side by side,
  // each team's player box score; before the game: season leaders and injuries. Live games refresh every 30s.
  state.gamePages = {};
  function openGame(key) {
    const [league, id] = key.split(":");
    if (!LEAGUE[league] || !id) return;
    const again = state.tab === "game";
    state.gameView = { league, id, from: again ? (state.gameView || {}).from : state.tab, y: again ? (state.gameView || {}).y : window.scrollY };
    state.tab = "game"; renderApp(); window.scrollTo(0, 0);
  }
  $app.addEventListener("click", e => {
    const og = e.target.closest("[data-open-game]");
    if (og) { e.preventDefault(); openGame(og.dataset.openGame); return; }
    const row = e.target.closest("[data-game]");
    if (!row) return;
    const skip = e.target.closest("button, a, summary, input, select, label, [data-team]");   // only controls inside the row
    if (skip && row.contains(skip)) return;
    openGame(row.dataset.game);
  });
  let gameTimer = null;
  async function loadGamePage(force) {
    const v = state.gameView, key = `${v.league}:${v.id}`, cur = state.gamePages[key];
    if (cur && (cur.loading || (!force && Date.now() - cur.at < 25e3))) return;
    state.gamePages[key] = { ...(cur || {}), loading: true };
    const r = document.getElementById("refresh"); if (r) r.classList.add("spin");
    try {
      const data = await getJSON(`${ESPN}/${LEAGUE[v.league].path}/summary?event=${encodeURIComponent(v.id)}`);
      state.gamePages[key] = { at: Date.now(), data };
    } catch (err) { state.gamePages[key] = { ...(cur || {}), at: Date.now(), loading: false, err: String(err.message || err) }; }
    if (state.tab === "game" && state.gameView && `${state.gameView.league}:${state.gameView.id}` === key) paintGamePage();
  }
  function renderGamePage() {
    clearInterval(gameTimer);
    document.getElementById("view").innerHTML = `
      <header class="top sticky-top brand-head"><div><button class="btn link back" type="button" id="gameBack">‹ Back</button></div>
        <button class="icon-btn" id="refresh" aria-label="Refresh">${ICON.refresh}</button></header>
      <div id="gamePage"><div class="empty">Loading game…</div></div>`;
    document.getElementById("gameBack").onclick = () => { clearInterval(gameTimer); state.tab = state.gameView.from || "today"; renderApp(); restoreScroll(state.gameView.y); };
    document.getElementById("refresh").onclick = () => loadGamePage(true);
    paintGamePage();
    loadGamePage(false);
    gameTimer = setInterval(() => {
      if (state.tab !== "game") { clearInterval(gameTimer); return; }
      const p = state.gamePages[`${state.gameView.league}:${state.gameView.id}`];
      const st = p && p.data && (((p.data.header || {}).competitions || [])[0] || {}).status;
      if (st && st.type && st.type.state === "in" && document.visibilityState === "visible") loadGamePage(true);
    }, 30e3);
  }
  function periodLabels(league, n) {
    const reg = { nfl: 4, cfb: 4, nba: 4, wnba: 4, cbb: 2, nhl: 3, chk: 3, mlb: 9 }[league] || n;
    return Array.from({ length: n }, (_, i) => i < reg ? String(i + 1) : league === "mlb" ? String(i + 1) : (league === "nhl" || league === "chk") && i === reg + 1 ? "SO" : (i - reg ? `${i - reg + 1}OT` : "OT"));
  }
  // ---- Play-by-play, one list for every sport (newest first). Football: ESPN groups plays by drive.
  // Baseball: only the result of each at-bat (ESPN also lists every pitch). Basketball: no substitutions or timeouts.
  function gamePlays(d, league) {
    const reg = { nfl: 4, cfb: 4, nba: 4, wnba: 4, cbb: 2, nhl: 3, chk: 3 }[league] || 4;
    const per = n => league === "cbb" ? (n <= 2 ? `H${n}` : n === 3 ? "OT" : `${n - 2}OT`) : n <= reg ? (league === "nhl" || league === "chk" ? `P${n}` : `Q${n}`) : (n - reg === 1 ? "OT" : `${n - reg}OT`);
    let raw = [];
    if (league === "nfl" || league === "cfb") {
      const dr = d.drives || {};
      for (const drive of [...(dr.previous || []), ...(dr.current ? [dr.current] : [])]) for (const p of drive.plays || []) raw.push({ ...p, team: p.team || drive.team });
      const seen = new Set(); raw = raw.filter(p => !seen.has(p.id) && seen.add(p.id));
    } else raw = d.plays || [];
    const out = [];
    for (const p of raw) {
      const type = (p.type || {}).type || "", ttext = (p.type || {}).text || "", text = String(p.text || "").trim();
      if (!text) continue;
      if (league === "mlb" && type !== "play-result" && !p.scoringPlay) continue;
      if (/^(Substitution|Full Timeout|Official ?TV ?Time ?Out|TV Timeout|OfficialTVTimeOut|Stoppage|Timeout)$/i.test(ttext)) continue;
      const n = (p.period || {}).number || 0;
      const when = league === "mlb" ? `${(p.period || {}).type === "Bottom" ? "Bot" : "Top"} ${n}` : `${per(n)} ${(p.clock || {}).displayValue || ""}`.trim();
      out.push({ id: String(p.id || ""), text, when, n, scoring: !!p.scoringPlay, team: String(((p.team || {}).id) || ""), away: p.awayScore, home: p.homeScore });
    }
    return out;
  }
  // Win probability: ESPN's home-team chance after each play, drawn as a line (top = home team), quarter lines marked.
  function winProbSvg(d, league, plays, awayName, homeName) {
    const wp = (d.winprobability || []).filter(x => typeof x.homeWinPercentage === "number");
    if (wp.length < 2) return "";
    const W = 300, H = 90, per = new Map(plays.map(p => [p.id, p.n]));
    const pts = wp.map((x, i) => `${(i / (wp.length - 1) * W).toFixed(1)},${((1 - x.homeWinPercentage) * H).toFixed(1)}`).join(" ");
    const marks = []; let last = per.get(String(wp[0].playId)) || 1;
    wp.forEach((x, i) => { const n = per.get(String(x.playId)); if (n && n !== last && i > 0) { marks.push({ x: i / (wp.length - 1) * W, n }); last = n; } });
    const lab = n => league === "mlb" ? String(n) : league === "cbb" ? (n === 2 ? "2nd half" : "OT") : n > 4 ? "OT" : `Q${n}`;
    const h = wp[wp.length - 1].homeWinPercentage, hp = Math.round(h * 100), ap = 100 - hp;
    const lead = league === "mlb" ? marks.filter((m, i) => i % 3 === 2) : marks;   // baseball: every 3rd inning
    return `<div class="gp-wp-now"><span>${esc(awayName)} <b>${ap}%</b></span><span>${esc(homeName)} <b>${hp}%</b></span></div>
      <svg class="gp-wp" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Win probability: ${esc(homeName)} ${hp}%, ${esc(awayName)} ${ap}%">
        <line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}" class="mid"/>
        ${lead.map(m => `<line x1="${m.x.toFixed(1)}" y1="0" x2="${m.x.toFixed(1)}" y2="${H}" class="per"/>`).join("")}
        <polyline points="${pts}" class="line" vector-effect="non-scaling-stroke"/></svg>
      <div class="gp-wp-axis small muted"><span>▲ ${esc(homeName)}</span><span>${lead.map(m => lab(m.n)).join(" · ")}</span><span>▼ ${esc(awayName)}</span></div>`;
  }
  function paintGamePage() {
    const box = document.getElementById("gamePage");
    if (!box) return;
    const v = state.gameView, page = state.gamePages[`${v.league}:${v.id}`] || {};
    const r = document.getElementById("refresh"); if (r) r.classList.toggle("spin", !!page.loading);
    if (!page.data) { box.innerHTML = `<div class="empty">${page.err ? "Couldn't load this game. Tap ↻ to try again." : "Loading game…"}</div>`; return; }
    const d = page.data, comp = ((d.header || {}).competitions || [])[0] || {}, s = state.sub;
    const st = (comp.status || {}).type || {}, pre = st.state === "pre", live = st.state === "in";
    const cs = comp.competitors || [];
    const home = cs.find(c => c.homeAway === "home") || cs[0] || {}, away = cs.find(c => c.homeAway === "away") || cs[1] || {};
    const tid = c => String((c.team || {}).id || c.id || "");
    const tname = c => (c.team || {}).displayName || (c.team || {}).name || "?";
    const tshort = c => (c.team || {}).abbreviation || (c.team || {}).shortDisplayName || tname(c);
    const logo = c => { const t = c.team || {}; return (t.logos && t.logos[0] && t.logos[0].href) || t.logo || ""; };
    const side = (c, won) => `<button type="button" class="gp-team ${won ? "won" : ""}" data-team="${esc(v.league)}:${esc(tid(c))}">
        ${logo(c) ? `<img src="${esc(logo(c))}" alt="">` : ""}<span class="gp-name">${c.curatedRank && c.curatedRank.current <= 25 ? `<span class="small muted">#${c.curatedRank.current}</span> ` : ""}${esc(tname(c))}</span>
        ${(c.record || [])[0] ? `<span class="small muted">${esc(c.record[0].summary || c.record[0].displayValue || "")}</span>` : ""}
        ${pre ? "" : `<span class="gp-score">${esc(c.score ?? "")}</span>`}</button>`;
    const done = st.state === "post";
    const gi = d.gameInfo || {}, venue = gi.venue || {};
    const tv = [...new Set((comp.broadcasts || []).map(b => (b.media || {}).shortName || (b.names || [])[0]).filter(Boolean))].join(", ");
    const when = pre ? new Intl.DateTimeFormat("en-US", { timeZone: s.timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(comp.date)) : "";
    const parts = [];
    parts.push(`<section class="gp-hero">
      <div class="gp-status ${live ? "live" : ""}">${live ? "● " : ""}${esc(pre ? when : st.shortDetail || st.detail || "")}</div>
      ${side(away, done && away.winner)}${side(home, done && home.winner)}
      <div class="small muted gp-meta">${[venue.fullName, (venue.address || {}).city, tv, gi.attendance ? `Attendance ${(+gi.attendance).toLocaleString()}` : ""].filter(Boolean).map(esc).join(" · ")}</div>
    </section>`);
    // Score by period
    const lsA = away.linescores || [], lsH = home.linescores || [];
    if (!pre && (lsA.length || lsH.length)) {
      const n = Math.max(lsA.length, lsH.length), labels = periodLabels(v.league, n);
      const cell = (ls, i) => esc(((ls[i] || {}).displayValue ?? (ls[i] || {}).value ?? ""));
      parts.push(sec("g-lines", v.league === "mlb" ? "Line score" : "Score by period", "", `<div class="gp-scroll"><table class="stand gp-lines"><thead><tr><th class="tm"></th>${labels.map(l => `<th>${l}</th>`).join("")}<th>T</th></tr></thead><tbody>
        ${[away, home].map(c => `<tr><td class="tm">${esc(tshort(c))}</td>${labels.map((_, i) => `<td>${cell(c.linescores || [], i)}</td>`).join("")}<td><b>${esc(c.score ?? "")}</b></td></tr>`).join("")}
      </tbody></table></div>`));
    }
    // Win probability (football, basketball, baseball; ESPN doesn't give it for hockey)
    const plays = pre ? [] : gamePlays(d, v.league);
    const wpHtml = pre ? "" : winProbSvg(d, v.league, plays, tshort(away), tshort(home));
    if (wpHtml) parts.push(sec("g-wp", "Win probability", "", `<div class="gp-wpbox">${wpHtml}</div>`));
    // Leaders (game leaders, or season leaders before the game)
    const leadersBy = id => ((d.leaders || []).find(l => String((l.team || {}).id) === id) || {}).leaders || [];
    const la = leadersBy(tid(away)), lh = leadersBy(tid(home));
    const cats = [...new Set([...la, ...lh].map(c => c.displayName || c.name))].slice(0, 6);
    if (cats.length) {
      const pick = (list, cat) => { const c = list.find(x => (x.displayName || x.name) === cat); const l = c && (c.leaders || [])[0]; return l ? `<div class="gp-leader"><b>${playerLink(v.league, l.athlete, ((l.athlete || {}).shortName) || ((l.athlete || {}).displayName) || "")}</b><span class="small muted">${esc(l.displayValue || "")}</span></div>` : `<div class="gp-leader muted">—</div>`; };
      parts.push(sec("g-leaders", pre ? "Season leaders" : "Top performers", "", `<div class="gp-lrow gp-lhead small muted"><span>${esc(tshort(away))}</span><span>${esc(tshort(home))}</span></div>`
        + cats.map(cat => `<div class="gp-lrow"><div class="gp-lcat small muted">${esc(cat)}</div><div class="gp-lpair">${pick(la, cat)}${pick(lh, cat)}</div></div>`).join("")));
    }
    // Scoring plays (football/college: scoringPlays; hockey/baseball: plays marked scoring)
    let scoring = d.scoringPlays || [];
    if (!scoring.length && (v.league === "nhl" || v.league === "chk" || v.league === "mlb")) scoring = (d.plays || []).filter(p => p.scoringPlay);
    if (scoring.length) {
      const pl = n => periodLabels(v.league, Math.max(n, 1))[n - 1] || n;
      parts.push(sec("g-scoring", "Scoring", scoring.length, scoring.map(p => {
        const t = String((p.team || {}).id || "") === tid(home) ? home : away;
        return `<div class="row gp-play">${logo(t) ? `<img src="${esc(logo(t))}" alt="">` : `<b>${esc(tshort(t))}</b>`}
          <div class="gp-ptext"><div>${esc(p.text || (p.type || {}).text || "")}</div><div class="small muted">${v.league === "mlb" ? esc((p.period || {}).displayValue || "") : `${esc(String(pl((p.period || {}).number || 0)))}${v.league === "mlb" ? "" : " · " + esc((p.clock || {}).displayValue || "")}`}</div></div>
          <span class="gp-pscore">${esc(String(p.awayScore ?? ""))}–${esc(String(p.homeScore ?? ""))}</span></div>`;
      }).join("")));
    }
    // Play-by-play, newest first: 10, then "Show all"
    if (plays.length) {
      const key = `${v.league}:${v.id}`, all = !!(state.gpAllPlays || {})[key], list = plays.slice().reverse();
      const shown = all ? list : list.slice(0, 10);
      const tlogo = id => { const c = id === tid(home) ? home : id === tid(away) ? away : null; return c && logo(c) ? `<img src="${esc(logo(c))}" alt="">` : `<span class="gp-noimg"></span>`; };
      parts.push(sec("g-plays", "Play-by-play", plays.length, shown.map(p => `<div class="row gp-pbp ${p.scoring ? "scoring" : ""}">${tlogo(p.team)}
          <div class="gp-ptext"><div>${esc(p.text)}</div><div class="small muted">${esc(p.when)}${p.scoring && p.away != null ? ` · ${esc(tshort(away))} ${esc(String(p.away))}–${esc(String(p.home))} ${esc(tshort(home))}` : ""}</div></div></div>`).join("")
        + (list.length > 10 ? `<div class="more"><button type="button" class="btn link" id="gpAllPlays">${all ? "Show the latest 10" : `Show all ${list.length} plays`}</button></div>` : "")));
    }
    // Team stats side by side
    const bt = ((d.boxscore || {}).teams || []);
    const statsOf = c => (bt.find(t => String((t.team || {}).id) === tid(c)) || {}).statistics || [];
    const sa = statsOf(away), sh = statsOf(home);
    if (sa.length || sh.length) {
      const seen = new Set(), rows = [];
      for (const st1 of sa) {
        const label = st1.label || st1.name; if (!label || seen.has(label)) continue; seen.add(label);
        const st2 = sh.find(x => (x.label || x.name) === label) || {};
        rows.push(`<tr><td>${esc(st1.displayValue ?? "")}</td><td class="gp-slabel">${esc(label)}</td><td>${esc(st2.displayValue ?? "")}</td></tr>`);
      }
      parts.push(sec("g-team", pre ? "Season team stats" : "Team stats", "", `<table class="gp-stats"><thead><tr><th>${esc(tshort(away))}</th><th></th><th>${esc(tshort(home))}</th></tr></thead><tbody>${rows.join("")}</tbody></table>`));
    }
    // Player box scores
    const bp = ((d.boxscore || {}).players || []);
    for (const [c, k] of [[away, "g-players-away"], [home, "g-players-home"]]) {
      const groups = ((bp.find(t => String((t.team || {}).id) === tid(c)) || {}).statistics || []).filter(g => (g.athletes || []).length);
      if (!groups.length) continue;
      const nice = n => ({ passing: "Passing", rushing: "Rushing", receiving: "Receiving", fumbles: "Fumbles", defensive: "Defense", interceptions: "Interceptions", kickReturns: "Kick returns", puntReturns: "Punt returns", kicking: "Kicking", punting: "Punting", forwards: "Forwards", defenses: "Defense", goalies: "Goalies", skaters: "Skaters", batting: "Batting", pitching: "Pitching" })[n] || (n ? n[0].toUpperCase() + n.slice(1) : "Players");
      parts.push(sec(k, `${tname(c)} players`, groups.reduce((n, g) => n + g.athletes.length, 0), groups.map(g => `<div class="gp-group">${esc(nice(g.name || g.text))}</div>
        <div class="gp-scroll"><table class="stand gp-box"><thead><tr><th class="tm">Player</th>${(g.labels || []).map(l => `<th>${esc(l)}</th>`).join("")}</tr></thead><tbody>
        ${g.athletes.map(a => `<tr${a.starter ? ' class="starter"' : ""}><td class="tm">${playerLink(v.league, a.athlete, (a.athlete || {}).shortName || (a.athlete || {}).displayName || "")}${(a.athlete || {}).position && (a.athlete.position.abbreviation) ? ` <span class="small muted">${esc(a.athlete.position.abbreviation)}</span>` : ""}</td>${(a.stats || []).map(x => `<td>${esc(x)}</td>`).join("")}</tr>`).join("")}
        </tbody></table></div>`).join("")));
    }
    // Before the game: injuries
    if (pre) {
      const inj = c => (((d.injuries || []).find(t => String((t.team || {}).id) === tid(c)) || {}).injuries || []);
      const list = [away, home].map(c => ({ c, items: inj(c) })).filter(x => x.items.length);
      if (list.length) parts.push(sec("g-injuries", "Injuries", list.reduce((n, x) => n + x.items.length, 0), list.map(x => `<div class="gp-group">${esc(tname(x.c))}</div>
        ${x.items.slice(0, 12).map(i => `<div class="row tp-inj"><span>${playerLink(v.league, i.athlete, (i.athlete || {}).displayName || "")} <span class="small muted">${esc(((i.athlete || {}).position || {}).abbreviation || "")}</span></span><span class="inj ${/out|reserve/i.test(i.status || "") ? "out" : /doubt/i.test(i.status || "") ? "doubt" : "q"}">${esc(i.status || "")}</span></div>`).join("")}`).join("")));
    }
    if (parts.length === 1) parts.push(`<div class="empty">${pre ? "Stats show up once the game starts." : "No stats for this game yet."}</div>`);
    box.innerHTML = parts.join("");
    const ap = document.getElementById("gpAllPlays");
    if (ap) ap.onclick = () => { const k = `${v.league}:${v.id}`; state.gpAllPlays = { ...(state.gpAllPlays || {}), [k]: !(state.gpAllPlays || {})[k] }; const y = window.scrollY; paintGamePage(); window.scrollTo(0, y); };
    box.querySelectorAll("details[data-sec]").forEach(dt => dt.addEventListener("toggle", () => {
      const m = { ...(store.get("teamSecs") || {}) }; m[dt.dataset.sec] = dt.open; store.set("teamSecs", m);
    }));
  }
