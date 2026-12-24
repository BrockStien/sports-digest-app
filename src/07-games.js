// Games tab, News, Schedule & standings, how to watch.
// Part of app.js: edit here, then run `node build.mjs` (see README).
  // ------------------------------------------- games: yesterday / today / tomorrow
  const favSet = () => new Set((state.sub ? state.sub.favorite_teams : []).map(f => f.toLowerCase()));
  const DAYS = [[-1, "Yesterday"], [0, "Today"], [1, "Tomorrow"]];
  const isStale = off => {
    const d = state.days[off];
    if (!d) return true;
    return Date.now() - d.at > (off === 0 ? 60e3 : 10 * 60e3);   // today refreshes every minute
  };

  async function loadDay(off) {
    if (state.loadingDay[off]) return;
    state.loadingDay[off] = true;
    paintRefresh();
    const s = state.sub;
    const ymd = ymdIn(s.timezone, off);
    const results = await Promise.all(s.leagues.filter(k => LEAGUE[k]).map(async key => {
      const lg = LEAGUE[key];
      try {
        const data = await getJSON(`${ESPN}/${lg.path}/scoreboard?` + qs({ ...(lg.params || {}), dates: ymd }));
        const parse = { fight: parseCard, golf: parseGolf, race: parseRace }[lg.kind] || parseGame;
        const games = (data.events || []).map(e => parse(e, key));
        // Lower divisions (FCS college football, e.g. South Dakota State): only your favorites' games.
        for (const grp of lg.extraGroups || []) {
          const favs = favSet();
          if (!favs.size) break;
          try {
            const more = await getJSON(`${ESPN}/${lg.path}/scoreboard?` + qs({ groups: grp, limit: "300", dates: ymd }));
            const have = new Set(games.map(g => g.key));
            games.push(...(more.events || []).map(e => parseGame(e, key)).filter(g => !have.has(g.key) && isFav(g, favs)));
          } catch { /* the main list still shows */ }
        }
        return { league: key, games };
      } catch (e) {
        return { league: key, games: [], error: true };
      }
    }));
    state.days[off] = { at: new Date(), leagues: results };
    state.loadingDay[off] = false;
    if (state.tab === "today" && state.day === off) paintToday(); else paintRefresh();
  }

  // ---- Weekly team recap: Monday to Wednesday at the top of Today, how each of your teams did last week
  // (Monday to Sunday in your time zone). Uses the team schedules the Schedule tab loads.
  function recapWeek(tz, now = Date.now()) {
    const ymd = t => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
    const dow = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(new Date(now)));
    const mon = Date.parse(ymd(now) + "T12:00:00Z") - (dow + 7) * 864e5, sun = mon + 6 * 864e5;
    const iso = t => new Date(t).toISOString().slice(0, 10);
    const f = (t, o) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o }).format(new Date(t));
    const label = `${f(mon, { month: "short", day: "numeric" })} – ${f(sun, new Date(mon).getUTCMonth() === new Date(sun).getUTCMonth() ? { day: "numeric" } : { month: "short", day: "numeric" })}`;
    return { show: dow >= 0 && dow <= 2, from: iso(mon), to: iso(sun), ymd, label };
  }
  // One team's week: record (NHL overtime / shootout losses as W–L–OT, ties as W–L–T) and each result.
  function recapTeam(t, info, wk) {
    const all = (info && info.games) || [];
    const games = all.filter(g => g.state === "post" && !g.postponed && wk.ymd(g.start) >= wk.from && wk.ymd(g.start) <= wk.to);
    if (!games.length) return { n: 0, rec: all.some(g => g.state !== "post" && !g.postponed) ? "No games" : "Off season", res: [] };
    let w = 0, l = 0, ot = 0, tie = 0;
    const res = games.map(g => {
      const mine = g.home.id === t.id ? g.home : g.away, o = mine === g.home ? g.away : g.home;
      const r = mine.winner ? "W" : o.winner ? "L" : (+mine.score > +o.score ? "W" : +mine.score < +o.score ? "L" : "T");
      if (r === "W") w++; else if (r === "T") tie++; else if (t.league === "nhl" && /OT|SO/i.test(g.detail || "")) ot++; else l++;
      const xt = (/\b(SO|OT)\b/i.exec(g.detail || "") || [])[1];   // "Final/OT", "Final/SO", "Final/2OT"
      return { r, text: `${r} ${mine.score}–${o.score}${xt ? " " + xt.toUpperCase() : ""} ${mine === g.home ? "vs" : "@"} ${o.abbr || o.name}`, key: g.key };
    });
    const extra = ot ? `–${ot}` : tie ? `–${tie}` : "";
    return { n: games.length, rec: `${w}–${l}${extra}`, res };
  }
  // Open / folded choices for Games-tab sections: kept for today only (tomorrow starts fresh).
  const todayKey = () => new Date().toLocaleDateString("en-CA");
  function gamesSecOpen(key, dflt) {
    const s = store.get("secOpen") || {};
    return s.day === todayKey() && key in (s.m || {}) ? !!s.m[key] : dflt;
  }
  function setGamesSecOpen(key, open) {
    const s = store.get("secOpen") || {};
    const m = s.day === todayKey() ? { ...(s.m || {}) } : {};
    m[key] = open; store.set("secOpen", { day: todayKey(), m });
  }
  function paintRecap() {
    const el = document.getElementById("recap");
    if (!el) return;
    const s = state.sub, sc = state.sched, wk = recapWeek(s.timezone);
    if (!wk.show || state.day !== 0 || !s.favorite_teams.length) { el.innerHTML = ""; return; }
    if (!sc.at || Date.now() - sc.at > 30 * 60e3) { if (!sc.loading) loadSchedules(); if (!sc.at) { el.innerHTML = ""; return; } }
    // Only teams that played last week (others are left out, like the rest of the Games tab).
    const rows = (sc.mine || []).map(t => ({ t, x: recapTeam(t, sc.teams[`${t.league}:${t.id}`], wk) })).filter(r => r.x.n > 0);
    if (!rows.length) { el.innerHTML = ""; return; }   // nobody played: no section
    // Folds open / closed like the league sections (remembered on this phone with them).
    const closed = !gamesSecOpen("recap", false);   // folded unless you opened it today
    el.innerHTML = `<details class="card league-sec recap" data-league-sec="recap" ${closed ? "" : "open"}>
      <summary class="card-head"><span>📅 Last week</span><span>${esc(wk.label)} · ${rows.length} team${rows.length === 1 ? "" : "s"} <span class="chev">▾</span></span></summary>
      ${rows.map(({ t, x }) => `<div class="row recap-row" data-team="${esc(t.league)}:${esc(t.id)}" role="button" tabindex="0">
        ${t.logo ? `<img class="logo" src="${esc(t.logo)}" alt="" loading="lazy">` : `<span class="logo"></span>`}
        <div class="recap-t"><b>${esc(t.name)}</b><div class="small muted recap-g">${x.res.map(r => `<span class="${r.r === "W" ? "w" : r.r === "L" ? "l" : ""}">${esc(r.text)}</span>`).join(" · ")}</div></div>
        <span class="recap-rec">${esc(x.rec)}</span></div>`).join("")}
    </details>`;
    const dt = el.querySelector("details");
    dt.addEventListener("toggle", () => {
      setGamesSecOpen("recap", dt.open);
      if (!dt.open) { const top = dt.getBoundingClientRect().top; if (top < 0) window.scrollBy(0, top - 12); }
    });
  }

  function renderToday() {
    const s = state.sub;
    const hasFavs = s.favorite_teams.length > 0;
    if (!hasFavs) state.myTeamsOnly = false;
    document.getElementById("view").innerHTML = `
      <div class="sticky-head can-compact brand-head">
      <header class="top static">
        <div><div class="kicker">${s.name ? "Hi, " + esc(s.name) : esc(APP_NAME)}</div><h1><span class="l-long">${esc(longDate(s.timezone, state.day))}</span><span class="l-short" aria-hidden="true">${esc(longDate(s.timezone, state.day).replace(/^(\w{3})\w*/, "$1"))}</span></h1></div>
        <button class="icon-btn" id="refresh" aria-label="Refresh scores">${ICON.refresh}</button>
      </header>
      <div class="seg wide" role="group" aria-label="Which day">
        ${DAYS.map(([off, label]) => `<button data-day="${off}" aria-pressed="${state.day === off}" aria-label="${label}"><span class="l-long">${label}</span><span class="l-short" aria-hidden="true">${{ Yesterday: "Yest.", Tomorrow: "Tmrw" }[label] || label}</span></button>`).join("")}
      </div>
      <div class="bar">
        <div class="seg" role="group" aria-label="Which games">
          <button data-f="mine" aria-pressed="${state.myTeamsOnly}" ${hasFavs ? "" : "disabled"}>My teams</button>
          <button data-f="all" aria-pressed="${!state.myTeamsOnly}">All games</button>
        </div>
        <span id="pkBtn">${pkButtonHtml()}</span>
        <span class="small muted" id="updated"></span>
      </div>
      </div>
      ${hasFavs ? "" : addFavsBox("Pick your favorite teams to see their games first, with tickets and alerts.")}
      <div id="pushLost"></div>
      <div id="recap"></div>
      <div id="games"><div class="empty">Loading games…</div></div>`;
    paintRecap();
    paintPushBanner();
    document.getElementById("refresh").onclick = () => loadDay(state.day);
    refreshPkBanner();
    document.querySelectorAll("[data-day]").forEach(b => b.onclick = () => {
      state.day = +b.dataset.day; state.showAllCollege = false; renderToday();
    });
    document.querySelectorAll("[data-f]").forEach(b => b.onclick = () => {
      state.myTeamsOnly = b.dataset.f === "mine";
      // Tapping "My teams" on a day none of them play shows that (instead of switching to all games again).
      state.forceMine = { ...(state.forceMine || {}), [state.day]: state.myTeamsOnly };
      renderToday();
    });
    if (state.days[state.day]) paintToday();
    if (isStale(state.day)) loadDay(state.day);
    refreshHead();   // re-rendered partway down the page: keep the compact header
  }

  function paintRefresh() {
    const r = document.getElementById("refresh");
    const busy = state.tab === "news" ? state.loadingNews : !!state.loadingDay[state.day];
    if (r) r.classList.toggle("spin", busy);
  }

  function updatedLabel(at) {
    const upd = document.getElementById("updated");
    if (upd) upd.textContent = "Updated " + new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(at);
  }

  function paintToday() {
    paintRefresh();
    const box = document.getElementById("games");
    const day = state.days[state.day];
    if (!box || !day) return;
    const s = state.sub;
    const favs = favSet();
    updatedLabel(day.at);

    // None of your teams play this day: open "All games" automatically (unless you just tapped "My teams").
    const favCount = day.leagues.reduce((n, r) => n + (r.error ? 0 : r.games.filter(g => isFav(g, favs)).length), 0);
    const auto = state.myTeamsOnly && favCount === 0 && !(state.forceMine || {})[state.day] && !day.leagues.some(r => r.error);
    const mineOnly = state.myTeamsOnly && !auto;
    const fm = document.querySelector('[data-f="mine"]'), fa = document.querySelector('[data-f="all"]');
    if (fm && fa) { fm.setAttribute("aria-pressed", String(mineOnly)); fa.setAttribute("aria-pressed", String(!mineOnly)); }
    const whenNone = { "-1": "played yesterday", "0": "play today", "1": "play tomorrow" }[state.day];
    // Shown whenever your teams aren't playing this day, whichever view you're on.
    const noneToday = favs.size > 0 && favCount === 0 && !day.leagues.some(r => r.error);
    let html = noneToday ? `<p class="notice small auto-all">None of your teams ${whenNone}${mineOnly ? "." : ", so here are all the games."}</p>` : "";
    let shown = 0;
    let failed = 0;
    for (const r of day.leagues) {
      const lg = LEAGUE[r.league];
      if (r.error) { failed++; continue; }
      let games = r.games.map(g => ({ g, fav: isFav(g, favs) }));
      if (mineOnly) games = games.filter(x => x.fav);
      let hidden = 0;
      if (!mineOnly && lg.busy && games.length > lg.busy && !state.showAllCollege) {
        const keep = games.filter(x => x.fav || (x.g.home && (x.g.home.rank || x.g.away.rank)));
        hidden = games.length - keep.length;
        games = keep;
      }
      if (!games.length) continue;
      const order = { in: 0, pre: 1, post: 2 };
      games.sort((a, b) => (b.fav - a.fav) || (order[a.g.state] - order[b.g.state]) || ((a.g.start || 0) - (b.g.start || 0)));
      shown += games.length;
      const unit = { fight: "card", golf: "tournament", race: "race" }[lg.kind] || "game";
      // Each league folds open/closed with a tap on its header. It opens by itself when one of your teams is in it;
      // otherwise it starts folded. A tap open or closed sticks for the rest of the day (on this phone).
      const liveN = games.filter(x => x.g.state === "in").length, favN = games.filter(x => x.fav).length;
      const closed = !gamesSecOpen(`${state.day}:${lg.key}`, favN > 0);
      html += `<details class="card league-sec" data-league-sec="${esc(lg.key)}" ${closed ? "" : "open"}>
        <summary class="card-head"><span>${esc(lg.name)}</span><span>${games.length} ${unit}${games.length === 1 ? "" : "s"}${liveN ? ` · <span class="live">${liveN} live</span>` : ""}${favN ? ` · ★${favN}` : ""} <span class="chev">▾</span></span></summary>
        ${games.map(x => x.g.kind === "fight" ? cardRow(x.g, x.fav, s) : isEvent(x.g) ? eventRow(x.g, x.fav, s) : gameRow(x.g, x.fav, s)).join("")}
        ${hidden ? `<div class="more"><button class="btn link" data-showall>Show ${hidden} more unranked games</button></div>` : ""}
      </details>`;
    }
    if (!shown) {
      const when = { "-1": "played yesterday", "0": "play today", "1": "play tomorrow" }[state.day];
      const word = { "-1": "yesterday", "0": "today", "1": "tomorrow" }[state.day];
      html += mineOnly
        ? (noneToday ? `<div class="empty"><button class="btn link" data-all>See all games</button></div>` : `<div class="empty">None of your teams ${when}.<br><button class="btn link" data-all>See all games</button></div>`)
        : `<div class="empty">No games ${word} in your leagues.</div>`;
    }
    if (failed) html += `<p class="small muted center" style="padding:8px 0">Couldn't reach ESPN for ${failed} league${failed > 1 ? "s" : ""}. Tap ↻ to try again.</p>`;
    box.innerHTML = html;
    box.querySelectorAll("[data-showall]").forEach(b => b.onclick = () => { state.showAllCollege = true; paintToday(); });
    box.querySelectorAll("[data-discuss]").forEach(b => b.onclick = () => discuss(b.dataset.discuss));
    box.querySelectorAll("[data-all]").forEach(b => b.onclick = () => { state.forceMine = { ...(state.forceMine || {}), [state.day]: false }; renderToday(); });
    box.querySelectorAll("details[data-league-sec]").forEach(dt => dt.addEventListener("toggle", () => {
      setGamesSecOpen(`${state.day}:${dt.dataset.leagueSec}`, dt.open);
      // Closed it from the pinned name partway down: bring the (now short) section back into view.
      if (!dt.open) { const top = dt.getBoundingClientRect().top; if (top < 0) window.scrollBy(0, top - 12); }
    }));
  }

  // ------------------------------------------------------------------- news
  const NEWS_SHORT = { cfb: "College FB", cbb: "College BB", chk: "College hockey", pga: "Golf", nascar: "NASCAR", f1: "F1" };
  // League buttons ("All · NFL · NHL …") used on News, Upcoming games and Standings. Remembers the pick
  // under storeKey; returns { html, pick } (pick = "" when the stored league isn't in this list).
  function leagueButtons(keys, storeKey, counts) {
    let pick = store.get(storeKey) || "";
    if (pick && !keys.includes(pick)) pick = "";
    const html = keys.length > 1 ? `<div class="news-lgs" role="group" aria-label="League">${[`<button type="button" class="news-lg" data-lgbtn="" aria-pressed="${!pick}">All</button>`,
      ...keys.map(k => `<button type="button" class="news-lg" data-lgbtn="${k}" aria-pressed="${pick === k}">${esc(NEWS_SHORT[k] || LEAGUE[k].name)}${counts ? ` <span>${counts[k]}</span>` : ""}</button>`)].join("")}</div>` : "";
    return { html, pick };
  }
  function wireLeagueButtons(box, storeKey, repaint) {
    box.querySelectorAll("[data-lgbtn]").forEach(b => b.onclick = () => { store.set(storeKey, b.dataset.lgbtn || null); repaint(); });
  }
  function articleIsFav(a, favs) {
    // Same rules as the email: ESPN's team tags first, then full names in the headline.
    // Team tags only count on stories about a few teams: roundups (playoff picture, power rankings,
    // "all 32 teams", bowl picks, betting) are tagged with 17-170 teams and aren't news about yours.
    const teamTags = (a.categories || []).filter(c => c.type === "team");
    for (const c of teamTags.length <= 5 ? teamTags : []) {
      const t = c.team || {};
      const tags = [c.description, t.description, t.abbreviation, t.name].filter(Boolean).map(x => String(x).toLowerCase());
      if (tags.some(x => favs.has(x))) return true;
      if (tags.some(x => [...favs].some(f => f.length > 4 && x.includes(f)))) return true;
    }
    const text = `${a.headline} ${a.description}`.toLowerCase();
    return [...favs].some(f => f.length > 4 && text.includes(f));
  }

  async function loadNews() {
    if (state.loadingNews) return;
    state.loadingNews = true;
    paintRefresh();
    let failed = 0;
    const lists = await Promise.all(state.sub.leagues.filter(k => LEAGUE[k]).map(async key => {
      try {
        const data = await getJSON(`${ESPN}/${LEAGUE[key].path}/news?limit=50`);
        return (data.articles || []).filter(a => !["Media", "Video"].includes(a.type) && (a.headline || "").trim()).map(a => ({
          league: key,
          headline: a.headline.trim(),
          description: (a.description || "").trim(),
          url: ((a.links || {}).web || {}).href || "",
          image: ((a.images || [])[0] || {}).url || "",
          published: a.published ? new Date(a.published) : null,
          categories: a.categories || [],
        }));
      } catch (e) {
        failed++;
        return [];
      }
    }));
    state.news = { at: new Date(), items: lists.flat(), failed };
    state.loadingNews = false;
    if (state.tab === "news") paintNews(); else paintRefresh();
  }

  function renderNews() {
    const s = state.sub;
    const hasFavs = s.favorite_teams.length > 0;
    if (state.newsMine === null) state.newsMine = hasFavs && s.favorites_only_headlines;
    if (!hasFavs) state.newsMine = false;
    document.getElementById("view").innerHTML = `
      <header class="top brand-head">
        <div><div class="kicker">${s.name ? "Hi, " + esc(s.name) : esc(APP_NAME)}</div><h1>News</h1></div>
        <button class="icon-btn" id="refresh" aria-label="Refresh news">${ICON.refresh}</button>
      </header>
      <div class="bar">
        <div class="seg" role="group" aria-label="Which news">
          <button data-n="mine" aria-pressed="${state.newsMine}" ${hasFavs ? "" : "disabled"}>My teams</button>
          <button data-n="all" aria-pressed="${!state.newsMine}">All news</button>
        </div>
        <span class="small muted" id="updated"></span>
      </div>
      ${hasFavs ? "" : addFavsBox("Pick your favorite teams to get news about them.")}
      <div id="newsLgs"></div>
      <div id="news"><div class="empty">Loading news…</div></div>`;
    document.getElementById("refresh").onclick = loadNews;
    document.querySelectorAll("[data-n]").forEach(b => b.onclick = () => { state.newsMine = b.dataset.n === "mine"; renderNews(); });
    if (state.news) paintNews();
    if (!state.news || Date.now() - state.news.at > 10 * 60e3) loadNews();
  }

  function ago(d) {
    if (!d || isNaN(d)) return "";
    const m = Math.round((Date.now() - d) / 60e3);
    if (m < 1) return "just now";
    if (m < 60) return `${m}m ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h}h ago`;
    const days = Math.round(h / 24);
    return days === 1 ? "yesterday" : `${days}d ago`;
  }

  function paintNews() {
    paintRefresh();
    const box = document.getElementById("news");
    if (!box || !state.news) return;
    updatedLabel(state.news.at);
    const favs = favSet();
    const seen = new Set();
    let items = state.news.items
      .filter(a => { const k = a.url || a.headline; return seen.has(k) ? false : seen.add(k); })
      .map(a => ({ ...a, fav: articleIsFav(a, favs) }));
    if (state.newsMine) items = items.filter(a => a.fav);
    items.sort((a, b) => (b.published || 0) - (a.published || 0));
    // League buttons ("All · NFL 1 · NHL 3 …"): only leagues with stories; your last pick is remembered.
    const counts = {};
    for (const a of items) counts[a.league] = (counts[a.league] || 0) + 1;
    const lgs = LEAGUES.map(l => l.key).filter(k => counts[k]);
    const { html: lgHtml, pick } = leagueButtons(lgs, "newsLeague", counts);
    const lgBox = document.getElementById("newsLgs");
    if (lgBox) { lgBox.outerHTML = `<div id="newsLgs">${lgHtml}</div>`; wireLeagueButtons(document.getElementById("newsLgs"), "newsLeague", paintNews); }
    if (pick) items = items.filter(a => a.league === pick);
    items = items.slice(0, 40);
    let html = items.length ? `<section class="card">${items.map(a => `
      <a class="news ${a.fav && !state.newsMine ? "fav" : ""}" href="${esc(a.url || "#")}" target="_blank" rel="noopener">
        <div class="news-txt">
          <div class="news-tag">${a.fav ? '<span class="star">★</span> ' : ""}${esc(LEAGUE[a.league].name)}${a.published ? ` · <span class="muted">${esc(ago(a.published))}</span>` : ""}</div>
          <div class="news-hl">${esc(a.headline)}</div>
          ${a.description ? `<div class="news-desc">${esc(a.description)}</div>` : ""}
        </div>
        ${a.image ? `<img class="news-img" src="${esc(a.image)}" alt="" loading="lazy">` : ""}
      </a>`).join("")}</section>`
      : state.newsMine
        ? `<div class="empty">No recent stories about your teams.<br><button class="btn link" data-allnews>See all news</button></div>`
        : `<div class="empty">No news right now.</div>`;
    if (state.news.failed) html += `<p class="small muted center" style="padding:8px 0">Couldn't reach ESPN for ${state.news.failed} league${state.news.failed > 1 ? "s" : ""}. Tap ↻ to try again.</p>`;
    box.innerHTML = html;
    box.querySelectorAll("[data-allnews]").forEach(b => b.onclick = () => { state.newsMine = false; renderNews(); });
  }

  // ------------------------------------------------------- schedule & standings
  // Each favorite team's upcoming games (with tickets) and the standings it's in.
  const STAND_COLS = {
    nfl: [["W-L", "rec"], ["PCT", "winpercent"], ["DIV", "divisionrecord"], ["STRK", "streak"]],
    nba: [["W-L", "rec"], ["PCT", "winpercent"], ["GB", "gamesbehind"], ["STRK", "streak"]],
    nhl: [["W-L-OT", "rec"], ["PTS", "points"], ["STRK", "streak"]],
    mlb: [["W-L", "rec"], ["PCT", "winpercent"], ["GB", "gamesbehind"], ["STRK", "streak"]],
    cfb: [["Conf", "vsconf"], ["Overall", "rec"], ["STRK", "streak"]],
    cbb: [["Conf", "vsconf"], ["Overall", "rec"], ["STRK", "streak"]],
    chk: [["Overall", "rec"], ["PCT", "winpercent"]],   // ESPN gives college hockey overall records only
    f1: [["PTS", "points"]],
    nascar: [["PTS", "points"]],
  };
  const STAND_URLS = {
    nfl: ["?level=3"], nba: ["?level=3"], nhl: ["?level=3"], mlb: ["?level=3"],
    cfb: ["?group=80", "?group=81"], cbb: ["?group=50"], chk: [""], f1: [""], nascar: [""],
  };
  const pctOf = rec => { const m = String(rec || "").match(/^(\d+)-(\d+)/); return m ? (+m[1] / Math.max(1, +m[1] + +m[2])) : 0; };

  // Favorites -> [{league, id, name, logo}] for team sports (uses the same team lists as My Teams).
  async function myTeamList() {
    const s = state.sub;
    const leagues = s.leagues.filter(k => LEAGUE[k] && !isPeople(k));
    await loadTeams(leagues);
    const favs = favSet();
    const out = [];
    for (const k of leagues) for (const t of state.teams[k] || []) {
      if (!t.id) continue;
      if ([t.name, t.nick, t.short, t.abbr].some(n => n && favs.has(n.toLowerCase())) && !out.some(o => o.league === k && o.id === t.id))
        out.push({ league: k, id: t.id, name: t.name, logo: t.logo, conf: t.conf || "" });
    }
    return out;
  }

  async function loadSchedules() {
    const sc = state.sched;
    if (sc.loading) return;
    sc.loading = true; paintSchedRefresh();
    try {
      sc.mine = await myTeamList();
      await Promise.all(sc.mine.map(async t => {
        const key = `${t.league}:${t.id}`;
        try {
          let data = await getJSON(`${ESPN}/${LEAGUE[t.league].path}/teams/${t.id}/schedule`);
          // After the season ESPN shows the playoff schedule, which is empty for teams that missed the playoffs:
          // fall back to the regular season (for "Last game" and the next-season line).
          // In the playoffs ESPN lists only playoff games: add the regular season so "Past games" is the whole season.
          if ((data.season || {}).type === 3) {
            const reg = await getJSON(`${ESPN}/${LEAGUE[t.league].path}/teams/${t.id}/schedule?seasontype=2`).catch(() => null);
            if (reg && (reg.events || []).length) data = { ...reg, team: data.team || reg.team, events: [...(reg.events || []), ...(data.events || [])] };
          }
          const byKey = new Map((data.events || []).map(e => parseGame(e, t.league)).filter(g => g.start).map(g => [g.key, g]));
          const games = [...byKey.values()].sort((a, b) => a.start - b.start);
          let rec = ((data.team || {}).recordSummary) || "", standing = ((data.team || {}).standingSummary) || "";
          // ESPN's one-line summary can be wrong (e.g. "1st in National Football Conference" for a #2 seed): use the standings.
          try {
            const tp = await getJSON(`${FN()}/teams?league=${encodeURIComponent(t.league)}&team=${encodeURIComponent(t.id)}`);
            if (tp && tp.team) { rec = tp.team.record || rec; standing = [tp.team.standing, tp.team.conference].filter(Boolean).join(" · ") || standing; }
          } catch { /* keep ESPN's */ }
          // Season over: when does the next one start (and who's first, once the schedule is out)?
          let opening = null;
          if (!games.some(g => g.state !== "post" && !g.postponed)) {
            try {
              const op = await getJSON(`${FN()}/teams?league=${encodeURIComponent(t.league)}&opening=1`);
              if (op && op.start) {
                opening = { start: op.start, year: op.year, first: null };
                const ns = await getJSON(`${ESPN}/${LEAGUE[t.league].path}/teams/${t.id}/schedule?season=${op.year}`).catch(() => null);
                const first = ((ns && ns.events) || []).map(e => parseGame(e, t.league)).filter(g => g.start && g.state === "pre").sort((a, b) => a.start - b.start)[0];
                if (first) opening.first = first;
              }
            } catch { /* no line */ }
          }
          sc.teams[key] = { at: Date.now(), games, rec, standing, opening };
        } catch { sc.teams[key] = { at: Date.now(), games: [], failed: true }; }
      }));
    } finally { sc.loading = false; }
    sc.at = Date.now();
    if (state.tab === "sched") paintSched(); else paintSchedRefresh();
    if (state.tab === "today") paintRecap();
  }

  async function loadStandings() {
    const sc = state.sched;
    const leagues = state.sub.leagues.filter(k => STAND_URLS[k]);
    sc.loading = true; paintSchedRefresh();
    await Promise.all(leagues.map(async k => {
      const groups = [];
      // Offseason: ESPN keeps last season's final table until the new one starts. Its scoreboard already
      // names the new season, so standings from an older season get a "Final … standings" note.
      const cur = getJSON(`${ESPN}/${LEAGUE[k].path}/scoreboard?limit=1`).then(d => +((d.season || {}).year || ((((d.leagues || [])[0] || {}).season) || {}).year) || 0).catch(() => 0);
      let seen = null;
      try {
        for (const q of STAND_URLS[k]) {
          const data = await getJSON(`https://site.api.espn.com/apis/v2/sports/${LEAGUE[k].path}/standings${q}`);
          const isRace = LEAGUE[k].kind === "race";
          const walk = (node, parent) => {
            const entries = (node.standings || {}).entries || [];
            if (entries.length && !seen && +node.standings.season) seen = { year: +node.standings.season, label: String(node.standings.seasonDisplayName || node.standings.season) };
            if (entries.length) {
              let name = String(node.shortName || node.name || "");
              if (k === "mlb") name = name.replace("American League", "AL").replace("National League", "NL");
              if ((k === "nba" || k === "nhl") && parent) name = `${String(parent.name || "").replace(/ern Conference$/, "").replace(/ Conference$/, "")} · ${String(node.name || "").replace(/ Division$/, "")}`;
              if (k === "cfb" && q === "?group=81") name = "FCS · " + name.replace(/^FCS /, "");
              if (isRace && /constructor/i.test(node.name || "")) return;    // drivers only
              groups.push({ name: isRace ? "Driver standings" : name, rows: entries.map(e => {
                const st = {};
                for (const x of e.stats || []) if (x.type && st[x.type] == null) st[x.type] = { v: x.value, d: x.displayValue ?? x.summary ?? "" };
                const who = e.team || e.athlete || {};
                const rec = st.total ? String(st.total.d).split(",")[0] : st.overall && st.overall.d ? String(st.overall.d).split(",")[0]
                  : st.wins ? `${st.wins.d}-${(st.losses || { d: 0 }).d}` + (st.otlosses ? `-${st.otlosses.d}` : "") : "";
                return { id: String(who.id || ""), name: who.displayName || who.name || "?", short: who.shortDisplayName || who.displayName || "?",
                         abbr: who.abbreviation || "", logo: (who.logos && who.logos[0] && who.logos[0].href) || (who.flag && who.flag.href) || "",
                         st, rec, rank: st.rank ? +st.rank.v : null };
              }) });
            }
            for (const c of node.children || []) walk(c, node);
          };
          walk(data, null);
        }
        for (const g of groups) g.rows.sort((a, b) => {
          if (k === "nhl") return ((b.st.points || {}).v || 0) - ((a.st.points || {}).v || 0);
          if (k === "cfb" || k === "cbb") return (pctOf((b.st.vsconf || {}).d) - pctOf((a.st.vsconf || {}).d)) || (pctOf(b.rec) - pctOf(a.rec));
          if (LEAGUE[k].kind === "race") return (a.rank || 999) - (b.rank || 999);
          return ((b.st.winpercent || {}).v ?? pctOf(b.rec)) - ((a.st.winpercent || {}).v ?? pctOf(a.rec));
        });
        const now = await cur;
        sc.standings[k] = { at: Date.now(), groups, final: seen && now > seen.year ? seen.label : "" };
      } catch { sc.standings[k] = { at: Date.now(), groups: [], failed: true }; }
    }));
    sc.loading = false;
    if (state.tab === "sched") paintSched(); else paintSchedRefresh();
  }

  function paintSchedRefresh() {
    const r = document.getElementById("refresh");
    if (r && state.tab === "sched") r.classList.toggle("spin", !!state.sched.loading);
  }

  function renderSched() {
    const sc = state.sched;
    if (!sc.inited) { sc.view = store.get("schedView") === "standings" ? "standings" : "schedule"; sc.inited = true; }
    document.getElementById("view").innerHTML = `
      <div class="sticky-head can-compact sched-head brand-head" data-ch="59">
      <header class="top static">
        <div><div class="kicker">My teams</div><h1>${sc.view === "standings" ? "Standings" : "Schedule"}</h1></div>
        <button class="icon-btn" id="refresh" aria-label="Refresh">${ICON.refresh}</button>
      </header>
      <div class="seg wide" role="group" aria-label="Schedule or standings">
        <button data-sv="schedule" aria-pressed="${sc.view === "schedule"}">Upcoming games</button>
        <button data-sv="standings" aria-pressed="${sc.view === "standings"}">Standings</button>
      </div>
      </div>
      <div id="sched"><div class="empty">Loading…</div></div>`;
    document.querySelectorAll("[data-sv]").forEach(b => b.onclick = () => { sc.view = b.dataset.sv; store.set("schedView", sc.view); renderSched(); });
    document.getElementById("refresh").onclick = () => sc.view === "standings" ? loadStandings() : loadSchedules();
    const stale = at => !at || Date.now() - at > 10 * 60e3;
    if (sc.view === "standings") {
      paintSched();
      if (state.sub.leagues.some(k => STAND_URLS[k] && stale((sc.standings[k] || {}).at))) loadStandings();
      if (!sc.mine) myTeamList().then(m => { sc.mine = m; if (state.tab === "sched") paintSched(); });
    } else {
      paintSched();
      if (stale(sc.at)) loadSchedules();
    }
    refreshHead();
  }

  function paintSched() {
    const box = document.getElementById("sched");
    if (!box) return;
    paintSchedRefresh();
    const sc = state.sched, s = state.sub;
    if (sc.view === "standings") return paintStandings(box);
    if (!sc.mine) { box.innerHTML = `<div class="empty">Loading your teams…</div>`; return; }
    if (!sc.mine.length) {
      box.innerHTML = addFavsBox(state.sub.favorite_teams.length
          ? "None of your favorites are teams with a schedule here (golf, racing and UFC events are on the Games tab)."
          : "Pick your favorite teams to see their upcoming games and tickets here.");
      return;
    }
    const day = d => new Intl.DateTimeFormat("en-US", { timeZone: s.timezone, weekday: "short", month: "short", day: "numeric" }).format(d);
    const schedLgs = LEAGUES.map(l => l.key).filter(k => sc.mine.some(t => t.league === k));
    const { html: lgBtns, pick } = leagueButtons(schedLgs, "schedLeague");
    box.innerHTML = lgBtns + sc.mine.filter(t => !pick || t.league === pick).map(t => {
      const key = `${t.league}:${t.id}`;
      const info = sc.teams[key];
      const head = `<div class="card-head"><button type="button" class="team-link" data-team="${esc(t.league)}:${esc(t.id)}">${t.logo ? `<img class="logo" src="${esc(t.logo)}" alt="" loading="lazy"> ` : ""}${esc(t.name)} <span class="chev">›</span></button>
        <span>${esc(LEAGUE[t.league].name)}</span></div>`;
      if (!info) return `<section class="card sched-card">${head}<div class="row muted">Loading…</div></section>`;
      if (info.failed) return `<section class="card sched-card">${head}<div class="row muted">Couldn't load this schedule. Tap ↻ to try again.</div></section>`;
      const upcoming = info.games.filter(g => g.state !== "post" && !g.postponed);
      const last = info.games.filter(g => g.state === "post").slice(-1)[0];
      const n = sc.full[key] ? upcoming.length : 5;
      const opp = g => {
        const home = g.home.id === t.id;
        const o = home ? g.away : g.home;
        return `${home ? "vs" : "@"} ${o.rank ? "#" + o.rank + " " : ""}${o.name}`;
      };
      const lastLine = last && !info.opening ? (() => {   // season over: no "Last game" line
        const mine = last.home.id === t.id ? last.home : last.away, o = mine === last.home ? last.away : last.home;
        const wl = mine.winner ? "W" : o.winner ? "L" : (+mine.score > +o.score ? "W" : +mine.score < +o.score ? "L" : "T");
        return `<div class="sched-last small muted">Last game: <strong class="${wl === "W" ? "win" : ""}">${wl} ${esc(mine.score)}–${esc(o.score)}</strong> ${esc(opp(last))} · ${esc(day(last.start))}</div>`;
      })() : "";
      const summary = [info.rec && `Record ${info.rec}`, info.standing].filter(Boolean).join(" · ");
      const rows = upcoming.slice(0, n).map(g => {
        const tk = ticketLink(g, true, { ...s, ticket_links: s.ticket_links === "none" ? "favorites" : s.ticket_links });
        const cal = calendarLink(g, true, s);   // "Off" in Settings → Email hides these too (calendar sync covers it)
        const time = g.state === "in" ? `<span class="live">● Live</span>` : g.tbd ? "Time TBD" : esc(timeIn(g.start, s.timezone));
        return `<div class="row sched-row tap-game" data-game="${esc(g.key)}">
          <div class="sched-main">
            <div class="sched-date">${esc(day(g.start))} <span class="game-more">${g.state === "in" ? "Stats" : "Preview"} ›</span></div>
            <div class="sched-opp"><strong>${esc(opp(g))}</strong></div>
            <div class="small muted">${time}${g.tv ? " · " + esc(g.tv) : ""}${g.venue ? " · " + esc(g.venue) : ""}</div>
          </div>
          <div class="actions">
            ${tk ? `<a class="pill ticket" href="${esc(tk.url)}" target="_blank" rel="noopener">🎟 ${esc(tk.label)}</a>` : ""}
            ${cal ? `<a class="pill cal" href="${esc(cal)}" target="_blank" rel="noopener">+ Calendar</a>` : ""}
          </div>
        </div>`;
      }).join("");
      return `<section class="card sched-card">${head}
        ${summary || lastLine ? `<div class="row sched-sum">${summary ? `<div class="small">${esc(summary)}</div>` : ""}${lastLine}</div>` : ""}
        ${rows || (info.opening ? (() => {
          const o = info.opening, f = o.first;
          const startDay = new Date(o.start + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
          const firstLine = f ? `First game: <strong>${esc(day(f.start))}</strong> ${esc(opp(f))}${f.tbd ? "" : " · " + esc(timeIn(f.start, s.timezone))}` : "";
          return `<div class="row next-season">🗓️ <span>Season's over. The next ${esc(LEAGUE[t.league].name)} season starts <strong>${esc(startDay)}</strong>.${firstLine ? `<br><span class="small">${firstLine}</span>` : ""}</span></div>`;
        })() : `<div class="row muted">No upcoming games scheduled right now.</div>`)}
        ${upcoming.length > 5 ? `<div class="more"><button class="btn link" data-full="${esc(key)}">${sc.full[key] ? "Show fewer" : `Show all ${upcoming.length} upcoming games`}</button></div>` : ""}
        ${pastBlock(key, info.games.filter(g => g.state === "post").reverse(), opp, day)}
      </section>`;
    }).join("") + `<p class="small muted center" style="padding:6px 0 14px">Ticket prices are from ESPN's ticket partner and change often. Golf, racing and UFC events are on the Games tab.</p>`;
    box.querySelectorAll("[data-full]").forEach(b => b.onclick = () => { sc.full[b.dataset.full] = !sc.full[b.dataset.full]; paintSched(); });
    wireLeagueButtons(box, "schedLeague", paintSched);
    box.querySelectorAll("[data-past]").forEach(b => b.onclick = () => {
      const k = b.dataset.past, y = window.scrollY; sc.past = sc.past || {};
      sc.past[k] = !sc.past[k]; paintSched(); window.scrollTo(0, y);
    });
  }
  // This season's finished games under each team, newest first: folded behind a button.
  function pastBlock(key, past, opp, day) {
    if (!past.length) return "";
    const sc = state.sched, open = !!(sc.past || {})[key], [, id] = key.split(":");
    const btn = `<div class="more"><button class="btn link" data-past="${esc(key)}">${open ? "Hide past games" : `Show ${past.length} past game${past.length > 1 ? "s" : ""}`}</button></div>`;
    if (!open) return btn;
    const rows = past.map(g => {
      const mine = g.home.id === id ? g.home : g.away, o = mine === g.home ? g.away : g.home;
      const wl = g.postponed ? "" : mine.winner ? "W" : o.winner ? "L" : (+mine.score > +o.score ? "W" : +mine.score < +o.score ? "L" : "T");
      return `<div class="row sched-row sched-past tap-game" data-game="${esc(g.key)}">
          <div class="sched-main">
            <div class="sched-date">${esc(day(g.start))} <span class="game-more">Stats ›</span></div>
            <div class="sched-opp"><strong>${esc(opp(g))}</strong></div>
          </div>
          ${g.postponed ? `<span class="small muted">${esc(g.detail || "Postponed")}</span>`
            : `<span class="tp-res ${wl === "W" ? "w" : wl === "L" ? "l" : ""}">${wl} ${esc(mine.score)}–${esc(o.score)}</span>`}
        </div>`;
    }).join("");
    return `<div class="past-head small muted">Past games</div>${rows}${btn}`;
  }

  function paintStandings(box) {
    const sc = state.sched, s = state.sub;
    const favs = favSet();
    const mineIds = new Set((sc.mine || []).map(t => `${t.league}:${t.id}`));
    const isMine = (k, r) => mineIds.has(`${k}:${r.id}`) || [r.name, r.short, r.abbr, r.name.split(" ").pop()].some(n => n && favs.has(n.toLowerCase()));
    const leagues = s.leagues.filter(k => STAND_URLS[k]);
    const showAll = k => sc.showAll[k] || !s.favorite_teams.length;   // no favorites: show whole leagues
    if (!leagues.length) { box.innerHTML = `<div class="empty">Standings aren't available for your leagues.</div>`; return; }
    // League buttons, same as News: "All · NFL · NHL …"; your last pick is remembered.
    const { html: lgBtns, pick } = leagueButtons(leagues, "standLeague");
    box.innerHTML = lgBtns + leagues.filter(k => !pick || k === pick).map(k => {
      const data = sc.standings[k];
      const fin = data && data.final ? `<span class="stand-final"> · Final ${esc(data.final)}<span class="sf-long"> standings</span></span>` : "";
      const head = `<div class="card-head"><span class="ch-name">${esc(LEAGUE[k].name)}${fin}</span>${data && data.groups.length && s.favorite_teams.length ? `<button class="btn link small" data-sall="${k}">${showAll(k) ? "Just my teams" : "Whole league"}</button>` : ""}</div>`;
      if (!data) return `<section class="card sched-card">${head}<div class="row muted">Loading…</div></section>`;
      if (data.failed || !data.groups.length) return `<section class="card sched-card">${head}<div class="row muted">No standings right now (it may be the off-season).</div></section>`;
      const race = LEAGUE[k].kind === "race";
      let groups = data.groups;
      if (!showAll(k)) {
        const withMine = groups.filter(g => g.rows.some(r => isMine(k, r)));
        groups = withMine.length ? withMine : race ? groups : [];
      }
      if (!groups.length) return `<section class="card sched-card">${head}<div class="row muted">None of your teams are in these standings. Tap <strong>Whole league</strong> to see them all.</div></section>`;
      const cols = STAND_COLS[k];
      return `<section class="card sched-card">${head}${groups.map(g => {
        let rows = g.rows;
        if (race && !showAll(k)) rows = rows.filter((r, i) => i < 10 || isMine(k, r));   // top 10 plus your drivers
        return `<div class="stand-group">${groups.length > 1 || !race ? `<div class="stand-name">${esc(g.name)}</div>` : ""}
          <table class="stand"><thead><tr><th class="tm">${race ? "Driver" : "Team"}</th>${cols.map(c => `<th>${c[0]}</th>`).join("")}</tr></thead>
          <tbody>${rows.map((r, i) => `<tr class="${isMine(k, r) ? "mine" : ""}${!race && r.id ? " tap" : ""}"${!race && r.id ? ` data-team="${esc(k)}:${esc(r.id)}"` : ""}>
            <td class="tm"><span class="rk">${race ? (r.rank || i + 1) : i + 1}</span>${r.logo && !race ? `<img class="logo" src="${esc(r.logo)}" alt="" loading="lazy">` : ""}${isMine(k, r) ? '<span class="star">★</span> ' : ""}${esc(race ? r.name : r.short)}</td>
            ${cols.map(c => `<td>${esc(c[1] === "rec" ? r.rec : ((r.st[c[1]] || {}).d ?? ""))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
      }).join("")}</section>`;
    }).join("");
    if (!s.favorite_teams.length) box.insertAdjacentHTML("afterbegin", addFavsBox("Pick your favorite teams to highlight them in the standings."));
    box.querySelectorAll("[data-sall]").forEach(b => b.onclick = () => { sc.showAll[b.dataset.sall] = !sc.showAll[b.dataset.sall]; paintSched(); });
    wireLeagueButtons(box, "standLeague", paintSched);
  }

  // ------------------------------------------------------------- how to watch
  // Turns ESPN's channel names into plain guidance. Streaming deals change, so this is a guide, not gospel.
  const OUT_OF_MARKET = {
    nhl: "ESPN+ (NHL out-of-market games)", nba: "NBA League Pass", mlb: "MLB.TV",
    nfl: "NFL Sunday Ticket (YouTube TV)", wnba: "WNBA League Pass",
  };
  const NETWORKS = [
    [/^espn\+$/, "ESPN app with an ESPN+ or ESPN Unlimited plan"],
    [/^(espn|espn2|espnu|espnews|abc|sec network|secn|acc network|accn|longhorn network)$/, "On TV, or the ESPN app (TV provider login or ESPN Unlimited)"],
    [/^(fox|fs1|fs2|btn|big ten network)$/, "On TV, or stream on FOX One"],
    [/^cbs$/, "On TV (free with an antenna), or stream on Paramount+"],
    [/^(cbssn|cbs sports network)$/, "On cable or a live-TV streaming service"],
    [/^nbc$/, "On TV (free with an antenna), or stream on Peacock"],
    [/^peacock$/, "Stream on Peacock"],
    [/^(prime video|amazon prime video|amazon)$/, "Stream on Prime Video (with Amazon Prime)"],
    [/^netflix$/, "Stream on Netflix"],
    [/^(tnt|tbs|trutv)$/, "On TV, or stream on HBO Max"],
    [/^(apple tv|apple tv\+|mls season pass)$/, "Stream on Apple TV"],
    [/^(nfl network|nfln)$/, "On TV, or stream on NFL+"],
    [/^nba tv$/, "On TV, or NBA League Pass"],
    [/^(nhl network)$/, "On TV (cable or live-TV streaming)"],
    [/^(mlb network|mlbn)$/, "On TV, or MLB.TV"],
    [/^youtube$/, "Free on YouTube"],
    [/^(espn\+ ppv|ppv|pay-per-view)$/, "Pay-per-view in the ESPN app"],
    [/^(golf chnl|golf channel|gc)$/, "On cable, or stream on Peacock"],
    [/^(hbo max|max)$/, "Stream on HBO Max"],
    [/^(usa|usa network)$/, "On cable or a live-TV streaming service"],
    [/^(cw|the cw)$/, "On TV (free with an antenna), or the CW app"],
    [/^(f1 tv|f1tv)$/, "Stream on F1 TV"],
  ];
  function watchInfo(g) {
    const names = (g.tv || "").split(",").map(x => x.trim()).filter(Boolean);
    if (!names.length) return [["Not announced yet", "Channels are usually posted a few days before the game."]];
    return names.map(n => {
      const k = n.toLowerCase();
      for (const [re, how] of NETWORKS) if (re.test(k)) return [n, how];
      if (/ppv/i.test(n)) return [n, "Pay-per-view in the ESPN app"];
      // Anything else is usually a regional or local channel.
      const out = OUT_OF_MARKET[g.league];
      return [n, `Regional channel: near the team it's on cable or streaming TV that carries ${n}, or its own app.` +
                 (out ? ` Out of market? Try ${out}. Local games may be blacked out there.` : " Check the team's website for other options.")];
    });
  }
  // 📺 Where to watch: its own box, with the channel in view before you open it.
  function watchBox(g) {
    if (g.state === "post" || g.postponed) return "";
    return `<details class="panel watch"><summary><span class="ph">📺 Where to watch</span><span class="pv">${esc(g.tv || "TBA")}</span></summary><ul>${
      watchInfo(g).map(([n, how]) => `<li><strong>${esc(n)}</strong> · ${esc(how)}</li>`).join("")
    }</ul><div class="small muted">Streaming deals change, so double-check with the service.</div></details>`;
  }

  // 📈 Betting lines: separate box, summary up front, full spread / total / moneyline inside.
  function linesBox(g) {
    const L = g.lines;
    if (!L) return "";
    const sp = side => side.line ? `${side.line}${side.odds ? ` <span class="muted">(${esc(side.odds)})</span>` : ""}` : "–";
    const summary = [L.details, L.total && `O/U ${L.total}`].filter(Boolean).join(" · ");
    // DraftKings links (Settings › Appearance can turn them off): each line opens that bet in DraftKings'
    // bet slip; the button opens the game. Opens the DraftKings app if it's installed, else their website.
    const on = (state.sub || {}).betting_links !== false && g.state !== "post", lk = (L.links || {});
    const cell = (html, url) => on && url ? `<td><a class="odds-link" href="${esc(url)}" target="_blank" rel="noopener">${html}</a></td>` : `<td>${html}</td>`;
    return `<details class="panel lines"><summary><span class="ph">📈 Betting lines</span><span class="pv">${esc(summary || "See lines")}</span></summary>
      <table class="odds"><thead><tr><th></th><th>Spread</th><th>Total</th><th>Money</th></tr></thead><tbody>
        <tr><td class="tm">${esc(g.away.abbr || g.away.name)}</td>${cell(sp(L.spread.away), lk.spreadAway)}${cell(L.total ? `o${esc(L.total)}${L.over ? ` <span class="muted">(${esc(L.over)})</span>` : ""}` : "–", lk.over)}${cell(esc(L.ml.away || "–"), lk.mlAway)}</tr>
        <tr><td class="tm">${esc(g.home.abbr || g.home.name)}</td>${cell(sp(L.spread.home), lk.spreadHome)}${cell(L.total ? `u${esc(L.total)}${L.under ? ` <span class="muted">(${esc(L.under)})</span>` : ""}` : "–", lk.under)}${cell(esc(L.ml.home || "–"), lk.mlHome)}</tr>
      </tbody></table>
      ${on && lk.game ? `<a class="btn dk-btn" href="${esc(lk.game)}" target="_blank" rel="noopener">Open game in DraftKings ↗</a>` : ""}
      <div class="small muted">${L.provider ? `Lines from ${esc(L.provider)} via ESPN. ` : ""}${on && lk.game ? "Tap a line to open it in DraftKings' bet slip. " : ""}For info only, and they move. Must be 21+ and only where sports betting is legal.</div></details>`;
  }

  // 🎬 Highlights and recap for finished games (open by default for your teams).
  function highlightsBox(g, fav) {
    const h = g.highlights;
    if (!h || (!h.vids.length && !h.recap)) return "";
    const mins = s => s ? ` · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "";
    return `<details class="panel hl" ${fav ? "open" : ""}><summary><span class="ph">🎬 Highlights${h.recap ? " & recap" : ""}</span><span class="pv">${h.vids.length ? `${h.vids.length} video${h.vids.length > 1 ? "s" : ""}` : "Recap"}</span></summary>
      ${h.recap ? `<a class="recap" href="${esc(g.link || "#")}" target="_blank" rel="noopener">📰 ${esc(h.recap)}</a>` : ""}
      ${h.vids.map(v => `<a class="vid" href="${esc(v.url)}" target="_blank" rel="noopener">
        ${v.thumb ? `<span class="thumb"><img src="${esc(v.thumb)}" alt="" loading="lazy"><span class="play">▶</span></span>` : `<span class="thumb play-only">▶</span>`}
        <span class="vt">${esc(v.title)}<span class="small muted">${mins(v.secs)} · ESPN</span></span></a>`).join("")}
    </details>`;
  }

  function actions(g, fav, s) {
    const t = ticketLink(g, fav, s);
    const c = calendarLink(g, fav, s);
    const chat = chatReady() && (state.chat.groups || []).length ? g : null;
    const w = watchBox(g);
    if (!t && !c && !chat && !w) return "";
    return `<div class="actions">
      ${t ? `<a class="pill ticket" href="${esc(t.url)}" target="_blank" rel="noopener">🎟 ${esc(t.label)}</a>` : ""}
      ${c ? `<a class="pill cal" href="${esc(c)}" target="_blank" rel="noopener">+ Calendar</a>` : ""}
      ${chat ? `<button type="button" class="pill chatpill" data-discuss="${esc(g.key)}">💬 Discuss</button>` : ""}
    </div>${w}`;
  }

  // Tap a team (logo or name) to open its team page.
  function teamLine(t, showScore, win, league) {
    const label = (t.rank ? `#${t.rank} ` : "") + t.name;
    const tap = league && t.id && LEAGUE[league] && !isPeople(league);
    const inner = `${t.logo ? `<img class="logo" src="${esc(t.logo)}" alt="" loading="lazy">` : ""}
      <span class="nm">${esc(label)} ${t.record ? `<span class="rec">${esc(t.record)}</span>` : ""}</span>`;
    return `<div class="teamline ${win ? "win" : ""}">
      ${tap ? `<button type="button" class="tl-team" data-team="${esc(league)}:${esc(t.id)}" aria-label="${esc(t.name)} team page">${inner}</button>` : inner}
      ${showScore ? `<span class="sc">${esc(t.score ?? "")}</span>` : ""}
    </div>`;
  }

  function gameRow(g, fav, s) {
    const live = g.state === "in", done = g.state === "post";
    const showScore = live || done;
    const aWin = done && (g.away.winner || (!g.home.winner && +g.away.score > +g.home.score));
    const hWin = done && !aWin;
    let status;
    if (g.postponed) status = `<div class="status">${esc(g.detail)}</div>`;
    else if (live) status = `<div class="status live">● Live · ${esc(g.detail)}</div>`;
    else if (done) status = `<div class="status">${esc(g.detail || "Final")}</div>`;
    else status = `<div class="status" style="text-transform:none;letter-spacing:0;font-size:13px;color:var(--ink);font-weight:600">${g.tbd ? "Time TBD" : esc(timeIn(g.start, s.timezone))}</div>`;
    const tapGame = LEAGUE[g.league] && !isPeople(g.league) && !g.postponed;
    if (tapGame) status = status.replace(/<\/div>$/, ` <span class="game-more">${live || done ? "Stats" : "Preview"} ›</span></div>`);
    return `<div class="row ${fav ? "fav" : ""} ${tapGame ? "tap-game" : ""}" ${tapGame ? `data-game="${esc(g.key)}"` : ""}>
      ${fav ? '<div class="small star" aria-label="Your team">★ Your team</div>' : ""}
      ${teamLine(g.away, showScore, aWin, g.league)}
      ${teamLine(g.home, showScore, hWin, g.league)}
      ${status}
      ${done ? highlightsBox(g, fav) : ""}
      ${actions(g, fav, s)}
      ${!done && !g.postponed ? linesBox(g) : ""}
    </div>`;
  }

  function cardRow(g, fav, s) {
    const when = g.state === "pre" ? esc(timeIn(g.start, s.timezone)) : g.state === "in" ? '<span class="status live">● Live</span>' : "Final";
    const bouts = g.bouts.slice(0, 5).map((b, i) => {
      const tag = i === 0 ? '<span class="tag">Main event</span>' : "";
      const div = b.division ? ` <span class="rec">· ${esc(b.division)}</span>` : "";
      if (b.state === "post" && (b.a.winner || b.b.winner)) {
        const [w, l] = b.a.winner ? [b.a, b.b] : [b.b, b.a];
        return `<div class="bout">${tag}<strong>${esc(w.name)}</strong> def. ${esc(l.name)}${b.result ? ` <span class="rec">(${esc(b.result)})</span>` : ""}${div}</div>`;
      }
      const rec = f => f.record ? ` <span class="rec">${esc(f.record)}</span>` : "";
      return `<div class="bout">${tag}${esc(b.a.name)}${rec(b.a)} <span class="muted">vs</span> ${esc(b.b.name)}${rec(b.b)}${div}</div>`;
    }).join("");
    return `<div class="row ${fav ? "fav" : ""}">
      <div class="matchup"><strong>${fav ? '<span class="star">★</span> ' : ""}${esc(g.card)}</strong><span class="when">${when}</span></div>
      ${[g.tv, g.venue].filter(Boolean).length ? `<div class="meta">${esc([g.tv, g.venue].filter(Boolean).join(" · "))}</div>` : ""}
      <div style="margin-top:6px">${bouts}</div>
      ${actions(g, fav, s)}
    </div>`;
  }

  // Golf leaderboard / race results card.
  function eventRow(g, fav, s) {
    const favs = new Set(s.favorite_teams.map(t => t.toLowerCase()));
    const mine = p => [p.name, p.short, p.name.split(" ").pop()].some(n => favs.has(n.toLowerCase()));
    const line = (pos, p, extra) => `<div class="bout ${mine(p) ? "mine" : ""}"><span class="pos">${esc(pos)}</span>${mine(p) ? '<span class="star">★</span> ' : ""}${esc(p.name)}${extra ? ` <span class="rec">${esc(extra)}</span>` : ""}</div>`;
    const top = (list, n, fmt) => {
      const shown = list.slice(0, n);
      const extraFavs = list.slice(n).filter(mine);     // your golfers/drivers further down
      return shown.map(fmt).join("") + (extraFavs.length ? `<div class="bout muted small">…</div>` + extraFavs.map(fmt).join("") : "");
    };
    let body = "", when;
    if (g.kind === "golf") {
      when = g.state === "in" ? `<span class="status live">● ${esc(g.detail || "Live")}</span>` : g.state === "post" ? "Final" : esc(new Intl.DateTimeFormat("en-US", { timeZone: s.timezone, weekday: "short", month: "short", day: "numeric" }).format(g.start));
      body = g.players.length && g.state !== "pre" ? top(g.players, 5, p => line(p.pos, p, p.score === "0" ? "E" : p.score)) : `<div class="bout muted">${g.players.length} players in the field</div>`;
    } else {
      const next = g.sessions.find(x => x.state !== "post");
      const live = g.sessions.find(x => x.state === "in");
      when = live ? `<span class="status live">● ${esc(live.name)}</span>` : g.state === "post" ? "Final"
        : g.start ? esc((g.sessions.length > 1 ? "Race " : "") + new Intl.DateTimeFormat("en-US", { timeZone: s.timezone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(g.start)) : "";
      if (g.state === "post" && g.results.length) {
        body = top(g.results, 3, p => line(["🥇", "🥈", "🥉"][p.order - 1] || `P${p.order}`, p, ""));
      } else {
        const done = [...g.sessions].reverse().find(x => x.state !== "pre" && x.results.length);
        if (done) body += `<div class="bout muted small">${esc(done.name)}${done.state === "in" ? " (live)" : ""}:</div>` + top(done.results, 3, p => line(`P${p.order}`, p, ""));
        if (g.sessions.length > 1) body += `<div class="sessions">${g.sessions.filter(x => x.state !== "post").map(x =>
          `<span>${esc(x.name)} <span class="muted">${x.start ? esc(new Intl.DateTimeFormat("en-US", { timeZone: s.timezone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(x.start)) : ""}</span></span>`).join("")}</div>`;
        if (!body && next) body = `<div class="bout muted">${esc(g.detail)}</div>`;
      }
    }
    return `<div class="row ${fav ? "fav" : ""}">
      <div class="matchup"><strong>${fav ? '<span class="star">★</span> ' : ""}${esc(g.card)}</strong><span class="when">${when}</span></div>
      ${[g.tv, g.venue].filter(Boolean).length ? `<div class="meta">${esc([g.tv, g.venue].filter(Boolean).join(" · "))}</div>` : ""}
      <div style="margin-top:6px">${body}</div>
      ${actions(g, fav, s)}
    </div>`;
  }
