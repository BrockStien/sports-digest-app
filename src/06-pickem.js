// Pick'em: picks, results, leaderboards, tiebreaker, Games-tab button.
// Part of app.js: edit here, then run `node build.mjs` (see README).
  // ------------------------------------------------------------ pick'em (inside a chat group)
  // The owner picks which games count (their teams and/or every game in some leagues). Members pick
  // a winner for each game until it starts; picks show to everyone at game time. The game watcher
  // grades them after the final; the leaderboard is this week (Mon–Sun) and the season.
  const PK_LEAGUES = [["nfl", "Every NFL game, by week"], ["cfb", "Top 25 games, by week"], ["nba", "Every NBA game, next 7 days"], ["nhl", "Every NHL game, next 7 days"], ["mlb", "Every MLB game, next 7 days"], ["cbb", "Games with a Top 25 team, next 7 days"], ["chk", "Games with a ranked team, next 7 days"]];
  // A group can run several Pick'ems, one of each kind: a whole league ("nfl", "nhl", ...) or "teams" (our teams).
  // Each has its own picks, leaderboard, tiebreaker and chat posts. Stored as { leagues: [...], teams: [...] }.
  const PK_NAME = { nfl: "NFL", cfb: "College Football", nba: "NBA", nhl: "NHL", mlb: "MLB", cbb: "College Hoops", chk: "College Hockey", teams: "Our Teams" };
  const PK_EMOJI = { nfl: "🏈", cfb: "🏈", nba: "🏀", cbb: "🏀", chk: "🏒", nhl: "🏒", mlb: "⚾", teams: "⭐" };
  const pkContests = set => [...((set && set.leagues) || []), ...((set && (set.teams || []).length) ? ["teams"] : [])];
  const pkTitle = c => PK_NAME[c] ? `${PK_NAME[c]} Pick'em` : "Pick'em";
  const pkSettingsFor = (set, c) => c === "teams" ? { leagues: [], teams: (set && set.teams) || [] } : { leagues: [c], teams: [] };
  const pkDay = ms => { const d = new Date(ms); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; };
  // NFL and college football go by ESPN's week ("Week 10"); other leagues by the next 7 days.
  // Pick'em week = Tuesday through Monday in Chicago (matches the leaderboard and the weekly winner post).
  function pkWeekStart(t = Date.now()) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" })
      .formatToParts(new Date(t)).map(x => [x.type, x.value]));
    const back = { Tue: 0, Wed: 1, Thu: 2, Fri: 3, Sat: 4, Sun: 5, Mon: 6 }[p.weekday];
    const ymd = new Date(Date.UTC(+p.year, +p.month - 1, +p.day - back)).toISOString().slice(0, 10);
    const at = [5, 6].map(h => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10), h))
      .find(ms => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", hourCycle: "h23" }).format(new Date(ms))) % 24 === 0) || Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10), 6);
    return { ymd, at };
  }
  const AV_COLORS = ["#e67e22", "#16a085", "#8e44ad", "#1f5fbf", "#c0392b", "#2c3e50", "#d35400", "#27ae60"];
  const avatar = (uid, name) => {
    let h = 0; for (const c of String(uid)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return `<span class="av" style="background:${AV_COLORS[h % AV_COLORS.length]}" title="${esc(name)}">${esc((name || "?").trim().charAt(0).toUpperCase())}</span>`;
  };
  const TB_DEFAULT = { nfl: 45, cfb: 52, nba: 225, wnba: 165, cbb: 140, nhl: 6, chk: 6, mlb: 9 };
  const PK_WEEKLY = { nfl: { max: { 1: 4, 2: 18, 3: 5 } }, cfb: { max: { 2: 16, 3: 1 } } };
  const SEASON_TYPE = { 1: "Preseason", 2: "", 3: "Playoffs" };
  // Which week a pick counts toward. NFL and college football: the league's official week ("2026-2-13").
  // Everything else: the Tuesday–Monday week, by its Tuesday ("2026-11-24").
  const pkWeekly = pk => PK_WEEKLY[pk.contest] && (pk.weekly || {})[pk.contest];
  const pkPeriod = pk => { const w = pkWeekly(pk); return w && w.week ? `${w.year}-${w.type}-${w.week}` : (pk.cal && pk.cal.ymd) || pkWeekStart().ymd; };
  const pkPeriodOf = (pk, gm) => { const w = pkWeekly(pk); return w && w.games.some(x => x.key === gm.key) ? `${w.year}-${w.type}-${w.week}` : pkWeekStart(+gm.start).ymd; };
  const NFL_POST = { 1: "Wild Card weekend", 2: "Divisional round", 3: "Championship weekend", 4: "Pro Bowl week", 5: "Super Bowl week" };
  function pkPeriodLabel(pk) {
    const w = pkWeekly(pk);
    if (w && w.week) {
      if (w.type === 3) return pk.contest === "nfl" ? NFL_POST[w.week] || `Playoffs · Week ${w.week}` : "Bowl season";
      return `${w.type === 1 ? "Preseason " : ""}Week ${w.week}`;
    }
    return pkCalLabel((pk.cal && pk.cal.ymd) || pkWeekStart().ymd);
  }
  // Seasons follow each league's dates as ESPN posts them (table league_seasons, refreshed daily). A season runs
  // until the next one starts. Our Teams and Overall count each pick in its own league's season.
  let PK_SEASONS = null;   // league -> [{ year, at }] oldest first
  async function pkLoadSeasons() {
    if (PK_SEASONS) return;
    const { data } = await sb.from("league_seasons").select("league,year,starts_at");
    const m = {};
    for (const r of data || []) (m[r.league] = m[r.league] || []).push({ year: r.year, at: Date.parse(r.starts_at) });
    for (const k in m) m[k].sort((a, b) => a.at - b.at);
    PK_SEASONS = m;
  }
  // Same rule as the database: latest start at or before t; earlier than everything on file, a year at a time;
  // nothing on file, Feb 1 (MLB, WNBA) or Aug 1 (the rest).
  function pkSeasonStartOf(lg, t = Date.now()) {
    const v = (PK_SEASONS || {})[lg] || [], at = v.filter(x => x.at <= t);
    if (at.length) return at[at.length - 1].at;
    if (v.length) { const d = new Date(v[0].at); while (+d > t) d.setUTCFullYear(d.getUTCFullYear() - 1); return +d; }
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "numeric" }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
    const startM = ["mlb", "wnba"].includes(lg) ? 2 : 8;
    return Date.UTC(+p.month >= startM ? +p.year : +p.year - 1, startM - 1, 1, 6);
  }
  const pkSeasonNth = (lg, off = 0) => { let s = pkSeasonStartOf(lg); for (let i = 0; i < -off; i++) s = pkSeasonStartOf(lg, s - 1000); return s; };
  // The leagues a Pick'em covers (Our Teams: its teams' leagues; Overall: everything the group runs).
  function pkLeagues(g, contest) {
    const set = (g && g.pickem) || {};
    const teamLgs = [...new Set((set.teams || []).map(t => t.league))];
    if (contest === "teams") return teamLgs.length ? teamLgs : ["nfl"];
    if (contest === "all") return [...new Set([...(set.leagues || []), ...teamLgs])];
    return [contest];
  }
  // Earliest start among those leagues for that season (used for how far back ‹ goes).
  const pkSeasonFrom = (g, contest, off = 0) => Math.min(...pkLeagues(g, contest).map(lg => pkSeasonNth(lg, off)));
  function pkSeasonLabel(contest, off) {
    if (contest === "teams" || contest === "all") return off === 0 ? "This season" : off === -1 ? "Last season" : `${-off} seasons ago`;
    const at = pkSeasonNth(contest, off), row = ((PK_SEASONS || {})[contest] || []).find(x => x.at === at);
    const ey = row ? row.year : null;   // ESPN's year: NBA 2027 = 2026-27
    const single = ["mlb", "nfl", "cfb", "wnba"].includes(contest);
    if (ey) return single ? `${ey} season` : `${ey - 1}–${String(ey % 100).padStart(2, "0")} season`;
    const y = new Date(at).getUTCFullYear();
    return single ? `${y} season` : `${y}–${String((y + 1) % 100).padStart(2, "0")} season`;
  }
  // How far back the ‹ button goes for Tuesday–Monday weeks: to the start of the season.
  const pkMinOff = (g, pk) => -Math.ceil((pkWeekStart().at - pkSeasonFrom(g, pk.contest, 0)) / (7 * 864e5));
  function pkCalLabel(ymd) {
    const f = (t, o) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o }).format(new Date(t));
    const a = Date.parse(ymd + "T12:00:00Z"), b = a + 6 * 864e5;
    return `Week of ${f(a, { month: "short", day: "numeric" })}–${f(b, new Date(a).getUTCMonth() === new Date(b).getUTCMonth() ? { day: "numeric" } : { month: "short", day: "numeric" })}`;
  }
  // sel.cal = a Tuesday–Monday week (0 = this week, -1 = last week, 1 = next week); without it, the next 7 days.
  // Weeks already loaded (and the ones next to the week on screen, fetched ahead) so swiping is instant. 60 s.
  const PK_CACHE = new Map();
  function pkGamesCached(settings, c, sel, fresh = false) {
    const key = c + "|" + JSON.stringify(settings) + "|" + JSON.stringify(sel), hit = PK_CACHE.get(key);
    if (!fresh && hit && Date.now() - hit.at < 60e3) return hit.p;
    const p = pkGames(settings, sel);
    PK_CACHE.set(key, { at: Date.now(), p });
    p.catch(() => PK_CACHE.delete(key));
    if (PK_CACHE.size > 40) PK_CACHE.delete(PK_CACHE.keys().next().value);
    return p;
  }
  // After a week is on screen: fetch last and next week in the background.
  function pkPrefetch(g) {
    const pk = state.pk, c = pk && pk.contest;
    if (!c || c === "all" || pk.setup) return;
    const settings = pkSettingsFor(g.pickem || {}, c);
    const near = [];
    if (PK_WEEKLY[c]) {
      const w = (pk.weekly || {})[c];
      if (!w || !w.week) return;
      const max = (PK_WEEKLY[c].max || {})[w.type] || 18;
      for (const d of [1, -1]) if (w.week + d >= 1 && w.week + d <= max) near.push({ ...(pk.weekSel || {}), [c]: { week: w.week + d, type: w.type } });
    } else {
      const off = pk.calOff || 0;
      for (const d of [1, -1]) if (off + d <= 4 && off + d >= pkMinOff(g, pk)) near.push({ cal: off + d });
    }
    setTimeout(() => near.forEach(sel => pkGamesCached(settings, c, sel)), 300);
  }
  async function pkGames(settings, sel = {}) {
    const now = Date.now(), out = new Map(), weekly = {};
    const cal = sel.cal == null ? null : (() => { const w = pkWeekStart(pkWeekStart().at + sel.cal * 7 * 864e5 + 36e5 * 12); return { off: sel.cal, ymd: w.ymd, at: w.at, end: pkWeekStart(w.at + 8 * 864e5).at }; })();
    const from = cal ? cal.at : now - 864e5, until = cal ? cal.end : now + 7 * 864e5;
    const keep = g => g.start && !g.postponed && g.home.id && g.away.id;
    const soon = g => +g.start >= from && +g.start < until;
    const ranked = (lg, g) => !(lg === "cfb" || lg === "cbb" || lg === "chk") || g.home.rank || g.away.rank;
    const jobs = [];
    for (const lg of settings.leagues || []) {
      if (!LEAGUE[lg] || !PK_WEEKLY[lg]) continue;
      const pick = sel[lg];
      const q = new URLSearchParams({ ...(LEAGUE[lg].params || {}), ...(pick ? { week: pick.week, seasontype: pick.type } : {}) });
      jobs.push(getJSON(`${ESPN}/${LEAGUE[lg].path}/scoreboard?${q}`).then(d => {
        const wk = (d.week || {}).number || (pick && pick.week) || 1, type = ((d.season || {}).type) || (pick && pick.type) || 2;
        weekly[lg] = { week: wk, type, year: (d.season || {}).year || new Date(now - 213 * 864e5).getUTCFullYear(), games: (d.events || []).map(e => parseGame(e, lg)).filter(keep).filter(g => ranked(lg, g)).sort((a, b) => a.start - b.start) };
      }).catch(() => { weekly[lg] = { week: pick ? pick.week : 0, type: pick ? pick.type : 2, games: [], failed: true }; }));
    }
    for (const t of settings.teams || []) {
      if (!LEAGUE[t.league] || (settings.leagues || []).includes(t.league) && PK_WEEKLY[t.league]) continue;   // already in that league's week
      jobs.push(getJSON(`${ESPN}/${LEAGUE[t.league].path}/teams/${t.id}/schedule`).then(d => (d.events || []).map(e => parseGame(e, t.league)).filter(keep).filter(soon).forEach(g => out.set(g.key, g))).catch(() => {}));
    }
    // ESPN no longer accepts a date range ("20261108-20261114" gives an error), so ask for each day.
    for (const lg of settings.leagues || []) {
      if (!LEAGUE[lg] || PK_WEEKLY[lg]) continue;
      for (let i = 0; i <= 7; i++) {
        const q = new URLSearchParams({ ...(LEAGUE[lg].params || {}), dates: pkDay((cal ? cal.at + 6 * 36e5 : now) + i * 864e5) });
        jobs.push(getJSON(`${ESPN}/${LEAGUE[lg].path}/scoreboard?${q}`).then(d => (d.events || []).map(e => parseGame(e, lg)).filter(keep).filter(soon)
          .filter(g => ranked(lg, g)).forEach(g => out.set(g.key, g))).catch(() => {}));
      }
    }
    await Promise.all(jobs);
    for (const w of Object.values(weekly)) for (const g of w.games) out.delete(g.key);
    return { weekly, cal, games: [...out.values()].sort((a, b) => a.start - b.start) };
  }
  async function renderPickem(g) {
    stopLive();
    const pk = state.pk && state.pk.groupId === g.id ? state.pk : (state.pk = { groupId: g.id, view: "picks", setup: false });
    const contests = pkContests(g.pickem);
    const overall = pk.contest === "all" && contests.length > 1;   // every Pick'em added together
    if (!overall && !contests.includes(pk.contest)) { pk.contest = contests[0] || ""; pk.at = 0; }
    state.pkGroup = g;
    const owner = g.my.role === "owner";
    const title = pk.setup || !pk.contest ? "🏆 Pick'em settings" : overall ? "🏅 Overall" : "🏆 " + esc(pkTitle(pk.contest));
    const chips = contests.length > 1 ? contests.map(c => `<button type="button" data-contest="${c}" aria-pressed="${!pk.setup && c === pk.contest}">${PK_EMOJI[c] || "🏆"} ${esc(PK_NAME[c] || c)}${(state.pkSum[g.id] || {}).by && state.pkSum[g.id].by[c] ? ` <span class="pk-count">${state.pkSum[g.id].by[c]}</span>` : ""}</button>`).join("")
        + `<button type="button" data-contest="all" aria-pressed="${!pk.setup && overall}">🏅 Overall</button>` : "";
    // One pinned block: the navy bar with the title, then which Pick'em, the tabs and the week (‹ ›), so they stay in reach.
    document.getElementById("view").innerHTML = `<div class="chat-head pk-top">
      <header class="top static brand-head"><div class="pk-hl"><button class="btn link back" id="back" aria-label="Back">‹</button>
        <h1 class="pk-title">${title}</h1></div>
        <div class="head-actions"><button class="icon-btn" id="refresh" aria-label="Refresh">${ICON.refresh}</button>
          <button type="button" class="pill-btn" id="toChat">💬 Chat</button></div></header>
      <div class="pk-strip">
        ${chips || owner ? `<div class="pk-contests" role="group" aria-label="Which Pick'em">${chips}${owner ? `<button type="button" class="pk-gear" id="pkSetup" aria-label="Pick'em settings" aria-pressed="${!!pk.setup}">⚙︎</button>` : ""}</div>` : ""}
        ${overall && !pk.setup ? "" : `<div class="seg wide" role="group" aria-label="Pick'em">
          ${[["picks", "Picks"], ["results", "Results"], ["board", "Leaderboard"]].map(([k, l]) => `<button data-pv="${k}" aria-pressed="${!pk.setup && pk.view === k}">${l}</button>`).join("")}
        </div>`}
        <div id="pkNav"></div>
      </div></div>
      <div id="pk"><div class="empty">Loading…</div></div>`;
    wirePkSwipe();
    const su = document.getElementById("pkSetup");
    if (su) su.onclick = () => { if (pk.setup) { pk.setup = false; } else { pk.setup = true; } renderPickem(g); window.scrollTo(0, 0); };
    document.getElementById("back").onclick = () => {
      if (state.chatFrom) {   // came from the Pick'em button on the Games tab, or from a chat: go back there
        backToFrom();
      } else { state.chat.groupId = null; state.chat.thread = null; renderChat(); }   // the list of groups
    };
    document.getElementById("toChat").onclick = () => openGroup(g.id, "general");
    document.querySelectorAll("[data-contest]").forEach(b => b.onclick = () => {
      if (b.dataset.contest === pk.contest && !pk.setup) return;
      Object.assign(pk, { contest: b.dataset.contest, setup: false, at: 0, tbDraft: null, calOff: 0, cal: null, seasonOff: 0, games: [], weekly: {}, picks: [], board: [], tiebreaks: [] });
      renderPickem(g); window.scrollTo(0, 0);
    });
    // A tab always shows that view, so it also closes "Choose which games count" (same as Cancel).
    document.querySelectorAll("[data-pv]").forEach(b => b.onclick = () => {
      if (pk.setup && !pkContests(g.pickem).length) { toast("Pick at least one Pick'em, then tap Save"); return; }
      pk.view = b.dataset.pv; pk.setup = false; renderPickem(g);
    });
    document.getElementById("refresh").onclick = () => { pk.at = 0; PK_CACHE.clear(); loadPickem(g); };
    paintPickem(g);
    if (!pk.at || Date.now() - pk.at > 60e3) loadPickem(g);
  }
  async function loadPickem(g) {
    const pk = state.pk;
    const r = document.getElementById("refresh"); if (r) r.classList.add("spin");
    const c = pk.contest;
    await pkLoadSeasons();
    if (c === "all") {
      const [{ data: rows }, { data: fp }] = await Promise.all([
        sb.rpc("pickem_board_all", { g: g.id, season_off: pk.seasonOff || 0 }),
        sb.from("pickem_picks").select("starts_at").eq("group_id", g.id).order("starts_at").limit(1),
        loadMembers(g.id),
      ]);
      if (pk !== state.pk || pk.contest !== c) return;
      Object.assign(pk, { board: rows || [], firstPick: fp && fp[0] ? Date.parse(fp[0].starts_at) : Date.now(), firstPickFor: "all", games: [], weekly: {}, cal: null, picks: [], at: Date.now() });
      if (state.chat.thread === "pickem" && state.chat.groupId === g.id) paintPickem(g);
      return;
    }
    const settings = pkSettingsFor(g.pickem || {}, c);
    const [games] = await Promise.all([
      c ? pkGamesCached(settings, c, PK_WEEKLY[c] ? (pk.weekSel || {}) : { cal: pk.calOff || 0 }) : Promise.resolve({ weekly: {}, games: [] }),
      loadMembers(g.id),
    ]);
    // The leaderboard's "Week" and the tiebreaker follow the week on screen (official week for NFL / college football).
    const period = pkPeriod({ contest: c, weekly: games.weekly, cal: games.cal });
    const [picks, board, tbs] = await Promise.all([
      sb.from("pickem_picks").select("*").eq("group_id", g.id).eq("contest", c)
        .or(`starts_at.gt.${new Date(Date.now() - 8 * 864e5).toISOString()},period.eq.${period}`).then(x => x.data || []),
      sb.rpc("pickem_board", { g: g.id, contest: c, period: pk.seasonOff ? "none" : period, season_off: pk.seasonOff || 0 }).then(x => x.data || []),
      sb.from("pickem_tiebreaks").select("*").eq("group_id", g.id).eq("contest", c).eq("period", period).then(x => x.data || []),
    ]);
    if (pk !== state.pk || pk.contest !== c) return;   // switched to another Pick'em while this loaded
    if (pk.firstPickFor !== c) {
      const { data: fp } = await sb.from("pickem_picks").select("starts_at").eq("group_id", g.id).eq("contest", c).order("starts_at").limit(1);
      pk.firstPick = fp && fp[0] ? Date.parse(fp[0].starts_at) : Date.now(); pk.firstPickFor = c;
    }
    Object.assign(pk, { games: games.games, weekly: games.weekly, cal: games.cal, picks, board, tiebreaks: tbs, at: Date.now() });
    if (state.chat.thread === "pickem" && state.chat.groupId === g.id) paintPickem(g);
  }
  function pkNavHtml(pk, mine) {
    const w = pkWeekly(pk);
    if (w) {
      const lg = pk.contest, max = (PK_WEEKLY[lg].max || {})[w.type] || 18;
      const label = `${SEASON_TYPE[w.type] ? SEASON_TYPE[w.type] + " · " : ""}Week ${w.week}`;
      const picked = w.games.filter(gm => mine.has(gm.key)).length;
      return `<div class="pk-week">
        <button type="button" class="icon-btn" data-wk="${esc(lg)}" data-dir="-1" ${w.week <= 1 ? "disabled" : ""} aria-label="Previous week">‹</button>
        <div class="pk-week-t"><div class="kicker">${esc(LEAGUE[lg].name)}${lg === "cfb" ? " · Top 25 games" : ""}</div><b>${esc(label)}</b>
          <div class="small muted">· ${picked} of ${w.games.length} picked</div></div>
        <button type="button" class="icon-btn" data-wk="${esc(lg)}" data-dir="1" ${w.week >= max ? "disabled" : ""} aria-label="Next week">›</button></div>`;
    }
    if (!pk.cal) return "";
    const off = pk.cal.off, picked = pk.games.filter(gm => mine.has(gm.key)).length;
    return `<div class="pk-week">
      <button type="button" class="icon-btn" data-cal="-1" ${off <= pkMinOff(state.pkGroup, pk) ? "disabled" : ""} aria-label="Previous week">‹</button>
      <div class="pk-week-t"><div class="kicker">${off === 0 ? "This week" : off === 1 ? "Next week" : off === -1 ? "Last week" : off < 0 ? `${-off} weeks ago` : `In ${off} weeks`}</div><b>${esc(pkCalLabel(pk.cal.ymd))}</b>
        <div class="small muted">· ${picked} of ${pk.games.length} picked</div></div>
      <button type="button" class="icon-btn" data-cal="1" ${off >= 4 ? "disabled" : ""} aria-label="Next week">›</button></div>`;
  }
  // Overall: every Pick'em in the group added together (each pick counts in its own league's season).
  // Wins (most wins first) or Win % (needs PK_MIN_PICKS decided picks to be ranked, so a 3–0 start can't top it).
  const PK_MIN_PICKS = 10;
  function paintOverall(g, box) {
    const pk = state.pk, off = pk.seasonOff || 0, past = off < 0, byPct = pk.sortPct;
    const all = past ? pk.board.filter(x => x.sw + x.sl + x.sp > 0) : pk.board;
    const pctOf = x => x.sw + x.sl ? x.sw / (x.sw + x.sl) : 0;
    const pct = x => x.sw + x.sl ? Math.round(100 * pctOf(x)) + "%" : "—";
    const ranked = byPct ? all.filter(x => x.sw + x.sl >= PK_MIN_PICKS).sort((a, b) => pctOf(b) - pctOf(a) || b.sw - a.sw || a.name.localeCompare(b.name)) : all;
    const waiting = byPct ? all.filter(x => x.sw + x.sl < PK_MIN_PICKS) : [];
    const order = pkContests(g.pickem);
    const breakdown = x => order.filter(c => x.by && x.by[c]).map(c => `${PK_EMOJI[c]} ${x.by[c][0]}–${x.by[c][1]}`).join(" · ");
    const row = (x, i) => `<tr class="${x.user_id === me() ? "mine" : ""}"><td class="tm"><span class="rk">${i + 1}</span>${i === 0 && x.sw > 0 ? (past ? "🏆 " : "👑 ") : ""}${esc(x.name)}${breakdown(x) ? `<div class="small muted pk-by">${esc(breakdown(x))}</div>` : ""}</td>
          ${past ? "" : `<td>${x.ww}-${x.wl}</td>`}<td>${byPct ? `${x.sw}-${x.sl}` : `<b>${x.sw}-${x.sl}</b>`}${x.sp ? `-${x.sp}` : ""}</td><td>${byPct ? `<b>${pct(x)}</b>` : pct(x)}</td></tr>`;
    box.innerHTML = `<div class="pk-week">
        <button type="button" class="icon-btn" data-season="-1" ${(pk.firstPick || Date.now()) >= pkSeasonFrom(g, "all", off) ? "disabled" : ""} aria-label="Previous season">‹</button>
        <div class="pk-week-t"><div class="kicker">${past ? "Final standings" : "All Pick'ems combined"}</div><b>${esc(pkSeasonLabel("all", off))}</b></div>
        <button type="button" class="icon-btn" data-season="1" ${off >= 0 ? "disabled" : ""} aria-label="Next season">›</button></div>
      <div class="seg wide pk-sort" role="group" aria-label="Rank by"><button type="button" data-sort="wins" aria-pressed="${!byPct}">Wins</button><button type="button" data-sort="pct" aria-pressed="${!!byPct}">Win %</button></div>` +
      (all.length ? `${ranked.length ? `<section class="card"><table class="stand pk-board"><thead><tr><th class="tm">Player</th>${past ? "" : "<th>Week</th>"}<th>Total</th><th>%</th></tr></thead><tbody>
        ${ranked.map(row).join("")}
        </tbody></table></section>` : `<div class="empty">Nobody has ${PK_MIN_PICKS} decided picks yet.</div>`}
        ${waiting.length ? `<p class="small muted center">Not ranked yet (under ${PK_MIN_PICKS} picks): ${waiting.map(x => `${esc(x.name)} ${x.sw}–${x.sl}`).join(", ")}</p>` : ""}
        <p class="small muted center">Wins from every Pick'em this group runs, added together. Each pick counts in its own league's season, using the league's official dates.${past ? "" : " Week = this Tuesday to Monday."}${byPct ? ` Win % ranks everyone with ${PK_MIN_PICKS}+ decided picks.` : " Heavy-schedule leagues (NHL, NBA, MLB) add more games, so check Win % too."}</p>`
        : `<div class="empty">No picks that season.</div>`);
    box.querySelectorAll("[data-sort]").forEach(b => b.onclick = () => { pk.sortPct = b.dataset.sort === "pct"; paintOverall(g, box); pkPinNav(box); });
    box.querySelectorAll("[data-season]").forEach(b => b.onclick = async () => {
      pk.seasonOff = Math.min(0, off + +b.dataset.season);
      pk.slideDir = +b.dataset.season;
      document.querySelectorAll("[data-season]").forEach(x => x.disabled = true);
      const { data } = await sb.rpc("pickem_board_all", { g: g.id, season_off: pk.seasonOff });
      pk.board = data || []; paintOverall(g, box); pkPinNav(box); pkSlideIn(box);
    });
  }
  function wirePkSeason(g, box) {
    const pk = state.pk;
    box.querySelectorAll("[data-season]").forEach(b => b.onclick = async () => {
      pk.seasonOff = Math.min(0, (pk.seasonOff || 0) + +b.dataset.season);
      pk.slideDir = +b.dataset.season;
      document.querySelectorAll("[data-season]").forEach(x => x.disabled = true);
      const { data } = await sb.rpc("pickem_board", { g: g.id, contest: pk.contest, period: pk.seasonOff ? "none" : pkPeriod(pk), season_off: pk.seasonOff });
      pk.board = data || []; paintPickem(g);
    });
  }
  function wirePkNav(g, box) {
    const pk = state.pk;
    box.querySelectorAll("[data-wk]").forEach(b => b.onclick = () => {
      const lg = b.dataset.wk, w = pk.weekly[lg];
      pk.weekSel = { ...(pk.weekSel || {}), [lg]: { week: w.week + +b.dataset.dir, type: w.type } };
      pk.slideDir = +b.dataset.dir;
      pk.at = 0; pk.tbDraft = null; document.querySelectorAll("[data-wk]").forEach(x => x.disabled = true);
      loadPickem(g);
    });
    box.querySelectorAll("[data-cal]").forEach(b => b.onclick = () => {
      pk.calOff = (pk.calOff || 0) + +b.dataset.cal; pk.tbDraft = null;
      pk.slideDir = +b.dataset.cal;
      pk.at = 0; document.querySelectorAll("[data-cal]").forEach(x => x.disabled = true);
      loadPickem(g);
    });
  }
  // The week (or season) row ‹ › lives in the pinned bar: paint as before, then move it up there.
  function pkPinNav(box) {
    const slot = document.getElementById("pkNav");
    if (!slot || !box) return;
    const w = box.querySelector(":scope > .pk-week");
    slot.replaceChildren(...(w ? [w] : []));
  }
  function paintPickem(g) {
    const box = document.getElementById("pk");
    paintPickemBody(g);
    pkPinNav(box);
    pkSlideIn(box);
    if (state.pk && state.pk.at) pkPrefetch(g);
  }
  // A new week slides in from the side it was swiped toward (right for next, left for last).
  function pkSlideIn(box) {
    const pk = state.pk, dir = pk && pk.slideDir;
    if (!box || !dir) return;
    pk.slideDir = 0;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { box.style.transition = box.style.transform = box.style.opacity = ""; return; }
    box.style.transition = "none";
    box.style.transform = `translateX(${dir * 28}%)`; box.style.opacity = "0";
    void box.offsetWidth;
    box.style.transition = "transform .24s cubic-bezier(.2,.8,.2,1), opacity .2s ease-out";
    box.style.transform = ""; box.style.opacity = "";
  }
  // Swipe on the games: the week follows your finger; let go past a quarter of the screen (or flick) for next / last
  // week (or season). On the pinned bar, a swipe changes tab. Vertical scrolling is left alone.
  function wirePkSwipe() {
    const view = document.getElementById("view");
    if (view.dataset.pkSwipe) return;   // the listeners stay on #view; install once
    view.dataset.pkSwipe = "1";
    let x0 = 0, y0 = 0, t0 = 0, dx = 0, mode = "off", inBar = false;
    const box = () => document.getElementById("pk");
    const navBtn = dir => { const b = document.querySelector(`#pkNav [data-dir="${dir}"], #pkNav [data-cal="${dir}"], #pkNav [data-season="${dir}"]`); return b && !b.disabled ? b : null; };
    const settle = () => { const b = box(); if (!b) return; b.style.transition = "transform .22s cubic-bezier(.2,.8,.2,1), opacity .2s"; b.style.transform = ""; b.style.opacity = ""; };
    view.addEventListener("touchstart", e => {
      const el = e.target, pk = state.pk;
      mode = "off";
      if (!document.getElementById("pkNav") || !pk || pk.setup || e.touches.length !== 1) return;
      if (e.touches[0].clientX <= EDGE) return;   // from the left edge: that's "swipe to go back"
      if (el.closest("input, textarea, select, .pk-contests, .brand-head")) return;
      inBar = !!el.closest(".pk-strip");
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now(); dx = 0; mode = "wait";
    }, { passive: true });
    view.addEventListener("touchmove", e => {
      if (mode === "off" || mode === "y") return;
      const t = e.touches[0], mx = t.clientX - x0, my = t.clientY - y0;
      if (mode === "wait") {
        if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
        mode = Math.abs(mx) > Math.abs(my) * 1.2 ? "x" : "y";
        if (mode === "y") return;
      }
      if (inBar) { dx = mx; return; }
      e.preventDefault();   // sideways: we move the week, the page doesn't scroll
      const b = box(); if (!b) return;
      dx = navBtn(mx < 0 ? 1 : -1) ? mx : mx * 0.25;   // a little give at the first / last week
      b.style.transition = "none";
      b.style.transform = `translateX(${dx}px)`;
      b.style.opacity = String(1 - Math.min(0.5, Math.abs(dx) / (window.innerWidth * 1.2)));
    }, { passive: false });
    const end = () => {
      const was = mode; mode = "off";
      if (was !== "x") return;
      const dir = dx < 0 ? 1 : -1, fast = Math.abs(dx) / Math.max(1, Date.now() - t0) > 0.45;
      if (inBar) {
        if (Math.abs(dx) < 50) return;
        const tabs = [...document.querySelectorAll("[data-pv]")], i = tabs.findIndex(b => b.getAttribute("aria-pressed") === "true");
        if (tabs[i + dir]) tabs[i + dir].click();
        return;
      }
      const btn = navBtn(dir), b = box();
      if (!btn || !b || !(Math.abs(dx) > window.innerWidth * 0.25 || (fast && Math.abs(dx) > 40))) return settle();
      b.style.transition = "transform .16s ease-in, opacity .16s ease-in";
      b.style.transform = `translateX(${-dir * window.innerWidth * 0.6}px)`; b.style.opacity = "0";
      setTimeout(() => {
        btn.click();   // loads that week; it slides in from the other side
        // Not in yet (slow connection)? Show that it's loading instead of a blank space.
        setTimeout(() => { const x = box(); if (x && state.pk && state.pk.slideDir) { x.innerHTML = `<div class="empty">Loading…</div>`; x.style.transition = "none"; x.style.transform = ""; x.style.opacity = ""; } }, 350);
      }, 150);
    };
    view.addEventListener("touchend", end);
    view.addEventListener("touchcancel", () => { if (mode === "x" && !inBar) settle(); mode = "off"; });
  }
  function paintPickemBody(g) {
    const box = document.getElementById("pk"), pk = state.pk;
    if (!box) return;
    const r = document.getElementById("refresh"); if (r) r.classList.remove("spin");
    const owner = g.my.role === "owner", settings = g.pickem || {};
    const configured = (settings.teams || []).length || (settings.leagues || []).length;
    if (pk.setup || (!configured && owner)) return paintPickemSetup(g, box);
    if (!configured) { box.innerHTML = `<div class="empty">The group owner hasn't picked which games count yet.</div>`; return; }
    if (!pk.at) { box.innerHTML = `<div class="empty">Loading games…</div>`; return; }
    const s = state.sub, mine = new Map(), all = new Map();
    for (const p of pk.picks) { const k = `${p.league}:${p.event_id}`; if (p.user_id === me()) mine.set(k, p); all.set(k, [...(all.get(k) || []), p]); }
    const day = d => new Intl.DateTimeFormat("en-US", { timeZone: s.timezone, weekday: "short", month: "short", day: "numeric" }).format(d);
    const ownerLink = "";   // settings: the ⚙︎ button in the pinned bar
    if (pk.contest === "all") return paintOverall(g, box);
    if (pk.view === "board") {
      const off = pk.seasonOff || 0, from = pkSeasonFrom(g, pk.contest, off), past = off < 0;
      const rows = past ? pk.board.filter(x => x.sw + x.sl + x.sp > 0) : pk.board;
      const nav = `<div class="pk-week">
        <button type="button" class="icon-btn" data-season="-1" ${(pk.firstPick || Date.now()) >= from ? "disabled" : ""} aria-label="Previous season">‹</button>
        <div class="pk-week-t"><div class="kicker">${past ? "Final standings" : "This season"}</div><b>${esc(pkSeasonLabel(pk.contest, off))}</b></div>
        <button type="button" class="icon-btn" data-season="1" ${off >= 0 ? "disabled" : ""} aria-label="Next season">›</button></div>`;
      if (past) {
        box.innerHTML = nav + (rows.length ? `<section class="card"><table class="stand pk-board"><thead><tr><th class="tm">Player</th><th>Season</th><th>%</th></tr></thead><tbody>
          ${rows.map((x, i) => `<tr class="${x.user_id === me() ? "mine" : ""}"><td class="tm"><span class="rk">${i + 1}</span>${i === 0 && x.sw > 0 ? "🏆 " : ""}${esc(x.name)}</td>
            <td><b>${x.sw}-${x.sl}</b>${x.sp ? `-${x.sp}` : ""}</td><td>${x.sw + x.sl ? Math.round(100 * x.sw / (x.sw + x.sl)) + "%" : "—"}</td></tr>`).join("")}
          </tbody></table></section><p class="small muted center">🏆 = season champion. Seasons follow each league's official dates${pk.contest === "teams" ? ", so each pick counts in its own league's season" : ""}.</p>` : `<div class="empty">No picks that season.</div>`);
        wirePkSeason(g, box);
        return;
      }
      box.innerHTML = nav + (rows.length ? `<section class="card"><table class="stand pk-board"><thead><tr><th class="tm">Player</th><th>Week</th><th>Season</th><th>%</th></tr></thead><tbody>
        ${rows.map((x, i) => `<tr class="${x.user_id === me() ? "mine" : ""}"><td class="tm"><span class="rk">${i + 1}</span>${i === 0 && x.sw > 0 ? "👑 " : ""}${esc(x.name)}</td>
          <td>${x.ww}-${x.wl}</td><td><b>${x.sw}-${x.sl}</b>${x.sp ? `-${x.sp}` : ""}</td><td>${x.sw + x.sl ? Math.round(100 * x.sw / (x.sw + x.sl)) + "%" : "—"}</td></tr>`).join("")}
        </tbody></table></section><p class="small muted center">${pkWeekly(pk) ? `Week = ${esc((LEAGUE[pk.contest] || {}).name || "")} ${esc(pkPeriodLabel(pk))}, the week shown in Picks.` : `Week = ${esc(pkCalLabel((pk.cal && pk.cal.ymd) || pkWeekStart().ymd).replace("Week of ", ""))}, the week shown in Picks (Tuesday to Monday).`} Season = ${pk.contest === "teams" ? "each pick counts in its own league's official season" : "the league's official season"}. Results update a couple of hours after each final.</p>${ownerLink}` : `<div class="empty">No picks yet.</div>${ownerLink}`);
      wirePkSeason(g, box);
    } else if (pk.view === "results") {
      // The week on screen (‹ › go back through the whole season).
      const period = pkPeriod(pk);
      const done = pk.picks.filter(p => p.starts_at <= new Date().toISOString() && (p.period || "") === period);
      const byGame = new Map();
      for (const p of done) { const k = `${p.league}:${p.event_id}`; if (!byGame.has(k)) byGame.set(k, []); byGame.get(k).push(p); }
      const name = id => (state.chat.members.find(m => m.user_id === id) || {}).display_name || "Former member";
      const mark = p => p.result === "win" ? "✅" : p.result === "loss" ? "❌" : p.result === "push" ? "➖" : p.result === "void" ? "🚫" : "⏳";
      box.innerHTML = pkNavHtml(pk, mine) + (byGame.size ? `<section class="card">${[...byGame.values()].sort((a, b) => b[0].starts_at.localeCompare(a[0].starts_at)).map(ps => `
        <div class="row pk-res"><div class="small muted">${esc(day(new Date(ps[0].starts_at)))} · ${esc(ps[0].matchup)}</div>
          <div class="pk-who">${ps.map(p => `<span class="pk-chip ${p.result || ""}">${mark(p)} ${esc(name(p.user_id))}: ${esc(p.team_name)}</span>`).join("")}</div></div>`).join("")}</section>
        <p class="small muted center">✅ right · ❌ wrong · ➖ tie · 🚫 picked after the start · ⏳ waiting for the final</p>` : `<div class="empty">No finished picks this week.</div>`);
      wirePkNav(g, box);
    } else {
      const nameOfM = id => (state.chat.members.find(m => m.user_id === id) || {}).display_name || "Former member";
      // Once a game starts: how the group split, who's on each side, and a tag for a lone pick.
      const pkSplit = (gm, ps, nm) => {
        const side = t => ps.filter(p => p.team_id === t.id);
        const a = side(gm.away), h = side(gm.home), n = a.length + h.length;
        if (!n) return "";
        const who = list => list.length ? `<span class="pk-avs">${list.slice(0, 6).map(p => avatar(p.user_id, nm(p.user_id))).join("")}</span>` : "";
        const label = list => list.map(p => p.user_id === me() ? "You" : nm(p.user_id).split(" ")[0]).slice(0, 3).join(", ") + (list.length > 3 ? ` +${list.length - 3}` : "");
        const lone = a.length === 1 && h.length >= 2 ? a[0] : h.length === 1 && a.length >= 2 ? h[0] : null;
        const loneTeam = lone ? (lone.team_id === gm.away.id ? gm.away : gm.home) : null;
        const won = gm.state === "post" && loneTeam && loneTeam.winner;
        return `<div class="pk-split" aria-label="${a.length} picked ${esc(gm.away.name)}, ${h.length} picked ${esc(gm.home.name)}">
          <div class="pk-bar"><i class="aw" style="width:${100 * a.length / n}%"></i><i class="hm" style="width:${100 * h.length / n}%"></i></div>
          <div class="pk-sidewho"><span>${who(a)}${a.length ? `<b>${a.length}</b> ${esc(label(a))}` : `<span class="muted">nobody</span>`}</span>
            <span>${h.length ? `<b>${h.length}</b> ${esc(label(h))}` : `<span class="muted">nobody</span>`}${who(h)}</span></div>
          ${lone ? `<span class="pk-lone ${won ? "won" : ""}">${won ? "🎯 Called it" : "🐺 Lone wolf"}: only ${lone.user_id === me() ? "you" : esc(nm(lone.user_id).split(" ")[0])} took the ${esc(loneTeam.name)}</span>` : ""}
        </div>`;
      };
      const card = (gm, showDay = true) => {
        const k = gm.key, my = mine.get(k), locked = gm.state !== "pre" || +gm.start <= Date.now();
        const side = t => {
          const picked = my && my.team_id === t.id;
          const won = gm.state === "post" && t.winner;
          // Logo = team page (record, injuries, roster); the rest of the button = pick.
          return `<div class="pk-side ${picked ? "picked" : ""} ${won ? "won" : ""} ${locked ? "locked" : ""}">
            <button type="button" class="pk-logo" data-team="${esc(gm.league)}:${esc(t.id)}" aria-label="${esc(t.name)} team page">${t.logo ? `<img src="${esc(t.logo)}" alt="" loading="lazy">` : `<span>${esc((t.abbr || t.name || "?").slice(0, 3))}</span>`}</button>
            <button type="button" class="pk-pick" ${locked ? "disabled" : ""} data-pick="${esc(k)}" data-team-id="${esc(t.id)}" aria-label="Pick ${esc(t.name)}">
              <span>${t.rank ? `<span class="small muted">#${t.rank}</span> ` : ""}${esc(t.name)}</span>${gm.state !== "pre" ? `<b>${esc(t.score ?? "")}</b>` : ""}</button>
            ${picked ? `<span class="pk-check">✓</span>` : ""}</div>`;
        };
        const everyone = locked ? (all.get(k) || []) : [];
        const when = gm.state === "in" ? `<span class="live">● ${esc(gm.detail)}</span>` : gm.state === "post" ? esc(gm.detail || "Final") : esc(gm.tbd ? "Time TBD" : timeIn(gm.start, s.timezone));
        return `<section class="card pk-game">
          <div class="pk-meta small muted"><span class="pk-meta-t">${showDay ? `${esc(LEAGUE[gm.league].name)} · ${esc(day(gm.start))} · ` : ""}${when}${gm.tv ? " · " + esc(gm.tv) : ""}${locked ? " · 🔒" : ""}</span>
            <button type="button" class="pk-preview" data-open-game="${esc(gm.key)}">📊 ${gm.state === "pre" ? "Preview" : "Stats"}</button></div>
          <div class="pk-sides">${side(gm.away)}<span class="pk-at">@</span>${side(gm.home)}</div>
          ${everyone.length >= 2 || (everyone.length === 1 && everyone[0].user_id !== me()) ? pkSplit(gm, everyone, nameOfM) : ""}
          ${!locked && !my ? `<div class="small muted pk-others">Tap a name to pick · tap a logo for team stats</div>` : ""}
        </section>`;
      };
      const blocks = [];
      const dayList = list => { let lastDay = ""; return list.map(gm => { const d = day(gm.start), head = d !== lastDay ? `<div class="pk-day">${esc(d)}</div>` : ""; lastDay = d; return head + card(gm, false); }).join(""); };
      const wk = pkWeekly(pk);
      if (wk) blocks.push(pkNavHtml(pk, mine) + (wk.failed ? `<div class="empty">Couldn't load this week. Tap ↻ to try again.</div>` : dayList(wk.games) || `<div class="empty">No games this week.</div>`));
      else if (pk.cal) blocks.push(pkNavHtml(pk, mine) + (dayList(pk.games) || `<div class="empty">No games this week.${pk.cal.off === 0 ? " Tap › for next week." : ""}</div>`));
      else if (pk.games.length) blocks.push(pk.games.map(gm => card(gm)).join(""));
      blocks.push(pkTiebreakHtml(pk));
      box.innerHTML = blocks.length ? blocks.join("") + `<p class="small muted center">Tap a team's name to pick it, or its logo for team stats. Swipe left or right for next or last week. Picks lock when each game starts, and everyone's picks show once it begins.</p>${ownerLink}`
        : `<div class="empty">No games in the next 7 days.</div>${ownerLink}`;
      wirePkNav(g, box);
      box.querySelectorAll("[data-pick]").forEach(b => b.onclick = () => makePick(g, b.dataset.pick, b.dataset.teamId));
      wireTiebreak(g, box);
    }

  }
  // Weekly tiebreaker: total points in the week's last game (Tuesday–Monday). Used only if the week ends in a tie.
  function pkTiebreakGame(pk) {
    const wk = pkWeekly(pk);
    if (wk) return [...wk.games].filter(gm => !gm.tbd).sort((a, b) => +b.start - +a.start || String(b.key).localeCompare(String(a.key)))[0] || null;
    const w = pk.cal || pkWeekStart(), end = pk.cal ? pk.cal.end : w.at + 7 * 864e5;
    const all = [...pk.games, ...Object.values(pk.weekly || {}).flatMap(x => x.games)].filter(gm => TB_DEFAULT[gm.league] && +gm.start >= w.at && +gm.start < end && !gm.tbd);
    return all.sort((a, b) => +b.start - +a.start || String(b.key).localeCompare(String(a.key)))[0] || null;
  }
  function pkTiebreakHtml(pk) {
    const gm = pkTiebreakGame(pk);
    if (!gm) return "";
    const tbs = pk.tiebreaks || [], mine = tbs.find(t => t.user_id === me());
    const locked = +gm.start <= Date.now() || gm.state !== "pre";
    const saved = mine && mine.event_id === gm.key.split(":")[1] ? mine.guess : null;
    const shown = pk.tbDraft != null ? pk.tbDraft : saved != null ? saved : TB_DEFAULT[gm.league];
    const total = gm.state !== "pre" ? (+gm.away.score || 0) + (+gm.home.score || 0) : null;
    const nm = id => id === me() ? "You" : ((state.chat.members.find(m => m.user_id === id) || {}).display_name || "Former member").split(" ")[0];
    const others = locked ? tbs.filter(t => t.event_id === gm.key.split(":")[1]).sort((a, b) => a.guess - b.guess) : [];
    return `<section class="card pk-tb" data-tb="${esc(gm.key)}">
      <div class="card-head">Tiebreaker<span>${esc(pkPeriodLabel(pk))}</span></div>
      <div class="pk-tb-body">
        <div class="pk-tb-q">Total ${gm.league === "nhl" || gm.league === "chk" ? "goals" : gm.league === "mlb" ? "runs" : "points"} in ${esc(gm.away.name)} @ ${esc(gm.home.name)}?</div>
        <div class="small muted">${esc(LEAGUE[gm.league].name)} · ${esc(new Intl.DateTimeFormat("en-US", { timeZone: state.sub.timezone, weekday: "short" }).format(gm.start))} ${esc(timeIn(gm.start, state.sub.timezone))}. Only used if the week ends in a tie; closest guess wins.</div>
        ${locked ? `<div class="pk-tb-locked">🔒 ${mine ? `Your guess: <b>${mine.guess}</b>` : "You didn't guess this week"}${total != null ? ` · ${gm.state === "post" ? "Final" : "So far"}: <b>${total}</b>` : ""}</div>
            ${others.length ? `<div class="pk-tb-all">${others.map(t => `<span class="pk-chip">${esc(nm(t.user_id))}: ${t.guess}</span>`).join("")}</div>` : ""}`
          : `<div class="pk-stepper"><button type="button" class="icon-btn" data-tb-step="-1" aria-label="Lower">−</button>
              <input type="number" inputmode="numeric" min="0" max="400" id="tbVal" value="${shown}" aria-label="Your total points guess">
              <button type="button" class="icon-btn" data-tb-step="1" aria-label="Higher">+</button></div>
            <button type="button" class="btn primary block pk-tb-submit" id="tbSubmit" data-saved="${saved != null ? saved : ""}">Submit tiebreaker</button>
            <div class="small muted center" id="tbState">${saved != null ? `Your guess: <b>${saved}</b> ✓` : "Not submitted yet"}</div>`}
      </div></section>`;
  }
  function wireTiebreak(g, box) {
    const card = box.querySelector("[data-tb]"), input = card && card.querySelector("#tbVal");
    if (!input) return;
    const pk = state.pk, gm = pkTiebreakGame(pk), btn = card.querySelector("#tbSubmit"), st = card.querySelector("#tbState");
    if (!gm) return;
    const clamp = v => Math.max(0, Math.min(400, Math.round(+v || 0)));
    // The button only lights up when the number differs from what's saved (or nothing is saved yet).
    const sync = () => {
      const saved = btn.dataset.saved, v = String(clamp(input.value));
      btn.disabled = input.value === "" || (saved !== "" && saved === v);
      btn.textContent = saved !== "" && saved !== v ? "Update tiebreaker" : "Submit tiebreaker";
    };
    card.querySelectorAll("[data-tb-step]").forEach(b => b.onclick = () => { input.value = clamp((+input.value || 0) + +b.dataset.tbStep); pk.tbDraft = +input.value; sync(); });
    input.oninput = () => { pk.tbDraft = input.value === "" ? null : clamp(input.value); sync(); };
    input.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); btn.click(); } };
    btn.onclick = async () => {
      const v = clamp(input.value); input.value = v;
      btn.disabled = true; btn.textContent = "Saving…";
      const [lg, ev] = gm.key.split(":");
      const { error } = await sb.rpc("set_tiebreak", { g: g.id, lg, ev, matchup: `${gm.away.name} @ ${gm.home.name}`, starts: new Date(gm.start).toISOString(), guess: v, contest: pk.contest, period: pkPeriod(pk) });
      if (error) { toast(error.message || "Couldn't save your guess"); sync(); return; }
      pk.tiebreaks = [...(pk.tiebreaks || []).filter(t => t.user_id !== me()), { user_id: me(), event_id: ev, league: lg, guess: v }];
      pk.tbDraft = null; btn.dataset.saved = String(v);
      st.innerHTML = `Your guess: <b>${v}</b> ✓`; toast("Tiebreaker saved"); input.blur(); sync();
    };
    sync();
  }
  async function makePick(g, key, teamId) {
    const pk = state.pk, gm = [...pk.games, ...Object.values(pk.weekly || {}).flatMap(w => w.games)].find(x => x.key === key);
    if (!gm) return;
    const [lg, ev] = key.split(":");
    const t = gm.home.id === teamId ? gm.home : gm.away;
    const cur = pk.picks.find(p => p.user_id === me() && `${p.league}:${p.event_id}` === key);
    const res = cur && cur.team_id === teamId
      ? await sb.rpc("clear_pick", { g: g.id, lg, ev, contest: pk.contest })
      : await sb.rpc("make_pick", { g: g.id, lg, ev, team: teamId, team_name: t.name, matchup: `${gm.away.name} @ ${gm.home.name}`, starts: new Date(gm.start).toISOString(), contest: pk.contest, period: pkPeriodOf(pk, gm) });
    if (res.error) { toast(res.error.message || "Couldn't save your pick"); return; }
    delete state.pkSum[g.id];
    pk.picks = pk.picks.filter(p => !(p.user_id === me() && `${p.league}:${p.event_id}` === key));
    if (!(cur && cur.team_id === teamId)) pk.picks.push({ group_id: g.id, user_id: me(), contest: pk.contest, league: lg, event_id: ev, team_id: teamId, team_name: t.name, matchup: `${gm.away.name} @ ${gm.home.name}`, starts_at: new Date(gm.start).toISOString(), result: null });
    paintPickem(g);
  }
  async function paintPickemSetup(g, box) {
    const pk = state.pk, cur = g.pickem || {};
    box.innerHTML = `<div class="empty">Loading your teams…</div>`;
    const mine = await myTeamList().catch(() => []);
    const curTeams = new Set((cur.teams || []).map(t => `${t.league}:${t.id}`));
    const teams = [...mine, ...(cur.teams || []).filter(t => !mine.some(m => m.league === t.league && m.id === t.id))];
    const fresh = !(cur.teams || []).length && !(cur.leagues || []).length;
    box.innerHTML = `<section class="card pk-setup">
      <h3>Pick'ems in this group</h3>
      <p class="small muted">Check one or more. Each is its own Pick'em with its own picks, leaderboard and weekly winner. Only you (the group owner) can change this.</p>
      <label class="pk-mode"><input type="checkbox" id="pkTeamsOn" ${(cur.teams || []).length || fresh ? "checked" : ""}> <span><b>⭐ Our teams</b><br><span class="small muted">Your favorite teams' games, any sports, next 7 days</span></span></label>
      <div class="pk-teams ${(cur.teams || []).length || fresh ? "" : "hidden"}">
        ${teams.length ? teams.map(t => `<label class="inv-team"><input type="checkbox" data-pk-team="${esc(t.league)}:${esc(t.id)}" data-name="${esc(t.name)}" ${fresh || curTeams.has(`${t.league}:${t.id}`) ? "checked" : ""}> ${esc(t.name)} <span class="small muted">${esc(LEAGUE[t.league] ? LEAGUE[t.league].name : t.league)}</span></label>`).join("")
          : `<p class="small muted">Add favorite teams in My Teams to choose them here.</p>`}
      </div>
      ${PK_LEAGUES.map(([k, l]) => `<label class="pk-mode"><input type="checkbox" data-pk-league="${k}" ${(cur.leagues || []).includes(k) ? "checked" : ""}> <span><b>${PK_EMOJI[k]} ${esc(PK_NAME[k])}</b><br><span class="small muted">${esc(l)}</span></span></label>`).join("")}
      <div class="subhead">Group chat</div>
      <label class="inv-team"><input type="checkbox" id="pkPosts" ${cur.posts === false ? "" : "checked"}> <span>Post Pick'em updates in the chat<br><span class="small muted">When picks lock, when a lone pick wins, and Tuesday's weekly winners</span></span></label>
      <button type="button" class="btn primary block" id="pkSave">Save</button>
      ${fresh ? "" : `<button type="button" class="btn link block" id="pkCancel">Cancel</button>`}
    </section>`;
    box.querySelector("#pkTeamsOn").onchange = e => box.querySelector(".pk-teams").classList.toggle("hidden", !e.target.checked);
    box.querySelector("#pkSave").onclick = async () => {
      const teamsOn = box.querySelector("#pkTeamsOn").checked;
      const settings = {
        teams: teamsOn ? [...box.querySelectorAll("[data-pk-team]")].filter(c => c.checked).map(c => { const [league, id] = c.dataset.pkTeam.split(":"); return { league, id, name: c.dataset.name }; }) : [],
        leagues: [...box.querySelectorAll("[data-pk-league]")].filter(c => c.checked).map(c => c.dataset.pkLeague),
        posts: box.querySelector("#pkPosts").checked,
      };
      if (teamsOn && !settings.teams.length) { toast("Check at least one team for Our teams, or uncheck it"); return; }
      if (!settings.teams.length && !settings.leagues.length) { toast("Check at least one Pick'em"); return; }
      const before = pkContests(cur), after = pkContests(settings), added = after.filter(c => !before.includes(c));
      const { error } = await sb.rpc("set_pickem", { g: g.id, settings });
      if (error) { toast("Couldn't save: " + error.message); return; }
      g.pickem = settings; pk.setup = false; pk.at = 0; pk.weekSel = {};
      if (added.length) pk.contest = added[0];   // jump to the one just added
      delete state.pkSum[g.id];
      toast(added.length ? `Added the ${added.map(pkTitle).join(" and ")}.` : "Saved.");
      renderPickem(g);
    };
    const c = box.querySelector("#pkCancel"); if (c) c.onclick = () => { pk.setup = false; renderPickem(g); };
  }


  // ------------------------------------------------------------ Pick'em shortcut on the Games tab
  // A Pick'em button next to "All games" (blue with a count when there are picks to make); tap = straight in.
  state.pkSum = {};
  async function refreshPkBanner() {
    try {
      if (state.chat.ok === false) return;
      if (!state.chat.groups) await loadGroups();
      const groups = (state.chat.groups || []).filter(g => pkContests(g.pickem).length).slice(0, 3);
      if (!groups.length) return paintPkBanner();
      paintPkBanner();
      await Promise.all(groups.map(async g => {
        const cur = state.pkSum[g.id];
        if (cur && Date.now() - cur.at < 10 * 60e3) return;
        const contests = pkContests(g.pickem).slice(0, 4);
        const mine = await sb.from("pickem_picks").select("contest,league,event_id").eq("group_id", g.id).eq("user_id", me()).gt("starts_at", new Date().toISOString()).then(x => x.data || []);
        const by = {};
        await Promise.all(contests.map(async c => {
          // Same games as the Make picks screen: the league's week (NFL, college football) or this Tuesday–Monday week.
          const games = await pkGames(pkSettingsFor(g.pickem, c), PK_WEEKLY[c] ? {} : { cal: 0 });
          const all = [...games.games, ...Object.values(games.weekly || {}).flatMap(w => w.games)];
          const open = all.filter(x => x.state === "pre" && +x.start > Date.now());
          const picked = new Set(mine.filter(p => p.contest === c).map(p => `${p.league}:${p.event_id}`));
          by[c] = open.filter(x => !picked.has(x.key)).length;
        }));
        state.pkSum[g.id] = { at: Date.now(), by, toPick: Object.values(by).reduce((t, n) => t + n, 0) };
      }));
      paintPkBanner();
    } catch { /* the shortcut is optional */ }
  }
  function paintPkBanner() {
    const el = document.getElementById("pkBtn");
    if (el) el.innerHTML = pkButtonHtml();
  }
  // Pick'em button next to "All games": blue (with a count) when there are picks to make.
  function pkButtonHtml() {
    const groups = (state.chat.groups || []).filter(g => pkContests(g.pickem).length);
    if (!groups.length) return "";
    const due = groups.map(g => ({ g, n: (state.pkSum[g.id] || {}).toPick || 0 })).sort((a, b) => b.n - a.n);
    const total = due.reduce((t, x) => t + x.n, 0);
    return `<button type="button" class="pk-btn ${total ? "due" : ""}" data-pk-open="${esc(due[0].g.id)}" aria-label="Pick'em${total ? `, ${total} to pick` : ""}">🏆<span class="pk-word"> Pick'em</span>${total ? ` <span class="pk-count">${total}</span>` : ""}</button>`;
  }
  $app.addEventListener("click", e => {
    const b = e.target.closest("[data-pk-open]");
    if (b) {
      e.preventDefault();
      // Open the Pick'em with the most picks to make.
      const by = (state.pkSum[b.dataset.pkOpen] || {}).by || {};
      const best = Object.entries(by).sort((a, c) => c[1] - a[1])[0];
      state.pk = best && best[1] ? { groupId: b.dataset.pkOpen, view: "picks", setup: false, contest: best[0] } : null;
      openGroup(b.dataset.pkOpen, "pickem", "", { tab: state.tab, y: window.scrollY });
    }
  });
