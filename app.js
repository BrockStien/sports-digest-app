/* Sports Digest web app.
   Sign in with an emailed code, pick leagues/teams/options (saved to Supabase,
   read each morning by the daily email job), and see today's games live from ESPN. */
(() => {
  "use strict";

  // ==================================================== 01-core.js
  // ------------------------------------------------------------------ setup
  const CFG = window.APP_CONFIG || {};
  const APP_NAME = CFG.APP_NAME || "Sports Digest";
  const ESPN = "https://site.api.espn.com/apis/site/v2/sports";
  const $app = document.getElementById("app");
  const $toast = document.getElementById("toast");

  const LEAGUES = [
    { key: "nfl", name: "NFL", path: "football/nfl" },
    { key: "nba", name: "NBA", path: "basketball/nba" },
    { key: "nhl", name: "NHL", path: "hockey/nhl" },
    { key: "mlb", name: "MLB", path: "baseball/mlb" },
    { key: "cfb", name: "College Football", path: "football/college-football",
      params: { groups: "80", limit: "300" }, extraGroups: ["81"], teamParams: { limit: "1000" }, busy: 12 },
    { key: "cbb", name: "Men's College Basketball", path: "basketball/mens-college-basketball",
      params: { groups: "50", limit: "400" }, teamParams: { limit: "1000" }, busy: 12 },
    { key: "chk", name: "Men's College Hockey", path: "hockey/mens-college-hockey", teamParams: { limit: "200" }, busy: 12 },
    { key: "ufc", name: "UFC", path: "mma/ufc", kind: "fight" },
    { key: "pga", name: "PGA Tour Golf", path: "golf/pga", kind: "golf" },
    { key: "f1", name: "Formula 1", path: "racing/f1", kind: "race" },
    { key: "nascar", name: "NASCAR Cup Series", path: "racing/nascar-premier", kind: "race" },
  ];
  // Individual sports: favorites are people (fighters, golfers, drivers), shown as one "event" card.
  const PEOPLE = { fight: "fighter", golf: "golfer", race: "driver" };
  const isPeople = k => !!(LEAGUE[k] && LEAGUE[k].kind);
  const isEvent = g => g.kind !== "game";
  const LEAGUE = Object.fromEntries(LEAGUES.map(l => [l.key, l]));
  const GAME_HOURS = { nfl: 3.5, cfb: 3.5, nba: 2.5, nhl: 2.5, mlb: 3, cbb: 2, chk: 2.5, ufc: 5, pga: 5, f1: 2, nascar: 4 };
  const TIMEZONES = [
    ["America/New_York", "Eastern"], ["America/Chicago", "Central"], ["America/Denver", "Mountain"],
    ["America/Phoenix", "Arizona"], ["America/Los_Angeles", "Pacific"], ["America/Anchorage", "Alaska"],
    ["Pacific/Honolulu", "Hawaii"],
  ];
  const detectedTz = (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Phoenix"; }
    catch { return "America/Phoenix"; }
  })();
  const DEFAULTS = {
    name: "", active: true, leagues: ["nfl", "nhl", "mlb", "cfb", "cbb"], favorite_teams: [],
    timezone: TIMEZONES.some(t => t[0] === detectedTz) ? detectedTz : "America/Phoenix",
    headlines_per_league: 3, favorites_only_headlines: true, calendar_links: "all",
    calendar_attachment: true, reminder_minutes: 30, ticket_links: "favorites",
    theme: "system", email_style: "detailed", email_frequency: "daily",
    favorite_players: [],   // players followed on any team (saved right away when you tap ☆)
    betting_links: true,    // DraftKings links in the betting lines box (Settings › Appearance)
  };
  const PUSH_ON = !!(CFG.VAPID_PUBLIC_KEY && CFG.VAPID_PUBLIC_KEY.length > 40);
  const NOTIFY_DEFAULTS = {
    notify_start: true, notify_final: true, notify_scores: false, notify_big_plays: true,
    notify_digest: false, notify_start_minutes: 30, notify_digest_hour: 7,
    notify_highlights: false, notify_milestones: false, notify_drama: false, notify_periods: false,
    notify_news: false, notify_schedule: false, notify_standings: false, notify_tickets: false,
    notify_ticket_price: 75, notify_events: false,
    quiet_hours: false, quiet_start: 23, quiet_end: 7,   // only finals come through between these hours
  };
  if (PUSH_ON) Object.assign(DEFAULTS, NOTIFY_DEFAULTS);
  const FIELDS = Object.keys(DEFAULTS);

  const configured = CFG.SUPABASE_URL && !/YOUR-PROJECT/.test(CFG.SUPABASE_URL)
    && CFG.SUPABASE_ANON_KEY && !/PASTE-YOUR/.test(CFG.SUPABASE_ANON_KEY);
  const sb = configured && window.supabase
    ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY,
        { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
    : null;

  const state = {
    user: null,        // signed-in account
    sub: null,         // saved settings row (null = hasn't finished signing up)
    draft: null,       // settings being edited
    tab: "today",
    pendingEmail: "",
    teams: {},         // league key -> [{name, abbr, logo, league}]
    teamsFailed: false,
    confs: {},          // college conferences per league
    myTeamsOnly: true,
    showAllCollege: false,
    day: 0,            // -1 yesterday, 0 today, 1 tomorrow
    days: {},          // day -> {at, leagues:[{league, games, error}]}
    loadingDay: {},
    news: null,        // {at, items, failed}
    loadingNews: false,
    newsMine: null,    // null = use the person's "only news about my teams" setting
    sched: { view: "schedule", teams: {}, standings: {}, showAll: {}, full: {}, loading: false },   // reset with resetSched(), never set to null
    chat: { ok: null, groups: null, groupId: null, thread: null, threadTitle: "", members: [], channel: null, poll: null, showSettings: false },
    isAdmin: false,    // in the app_admins table (the database re-checks this on every admin request)
    wantAdmin: false,  // opened from a watchdog notification: show the Admin page once we know
    admin: { view: "status", data: null, at: 0, loading: false, err: "", filter: "all", q: "" },
  };
  // Tab data that pages read directly can never be null or missing: setting it to null (or anything that
  // isn't an object) gives a fresh, empty copy instead. (Dec 20: state.sched = null broke the Schedule tab.)
  const FRESH = {
    sched: () => ({ view: "schedule", teams: {}, standings: {}, showAll: {}, full: {}, loading: false }),
    chat: () => ({ ok: null, groups: null, groupId: null, thread: null, threadTitle: "", members: [], channel: null, poll: null, showSettings: false }),
    admin: () => ({ view: "status", data: null, at: 0, loading: false, err: "", filter: "all", q: "" }),
  };
  for (const [k, make] of Object.entries(FRESH)) {
    let v = state[k];
    Object.defineProperty(state, k, { enumerable: true, get: () => v, set: x => { v = x && typeof x === "object" ? x : make(); } });
  }

  // ---------------------------------------------------------------- theme
  // "system" follows the phone's light/dark setting; "light"/"dark" override it.
  // Remembered on this device (so it applies instantly) and in the account (so it follows you).
  function applyTheme(t) {
    t = t === "light" || t === "dark" ? t : "system";
    if (t === "system") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    try { localStorage.setItem("theme", t); } catch { /* private mode */ }
  }

  // ---------------------------------------------------------------- helpers
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  let toastTimer;
  let showHeader = () => {};   // set up by the auto-hiding header below
  let refreshHead = () => {};
  function toast(msg) {
    $toast.textContent = msg; $toast.classList.remove("has-undo");
    $toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $toast.classList.remove("show"), 3200);
  }
  const ICON = {
    today: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
    teams: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12z"/></svg>',
    news: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/></svg>',
    sched: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
  };

  async function fetchJSON(url) {
    const r = await fetch(url, { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  // ESPN blocks some phones and networks (e.g. iCloud Private Relay) with "Access Denied".
  // Then we ask our "espn" server function, which fetches the same address, and keep using it for 6 hours.
  const ESPN_HOST = /^https:\/\/site(\.web)?\.api\.espn\.com\//;
  let espnViaServer = (() => { try { return Number(localStorage.getItem("espnVia") || 0) > Date.now(); } catch { return false; } })();
  function rememberEspnBackup() {
    espnViaServer = true;
    try { localStorage.setItem("espnVia", String(Date.now() + 6 * 3600e3)); } catch { /* fine */ }
  }
  async function getJSON(url) {
    if (!ESPN_HOST.test(url) || !CFG.SUPABASE_URL) return fetchJSON(url);
    const backup = () => fetchJSON(`${CFG.SUPABASE_URL.replace(/\/$/, "")}/functions/v1/espn?url=${encodeURIComponent(url)}`);
    if (espnViaServer) return backup().catch(() => fetchJSON(url));
    try { return await fetchJSON(url); }
    catch (e) {
      try { const d = await backup(); rememberEspnBackup(); return d; }
      catch { throw e; }
    }
  }
  const qs = o => new URLSearchParams(o).toString();
  function ymdIn(tz, offsetDays = 0) {
    const d = new Date(Date.now() + offsetDays * 864e5);
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
      .format(d).replace(/-/g, "");
  }
  function timeIn(date, tz) {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(date);
  }
  function longDate(tz, offsetDays = 0) {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", month: "short", day: "numeric" })
      .format(new Date(Date.now() + offsetDays * 864e5));
  }

  // ------------------------------------------------------------ ESPN parsing
  function team(c) {
    const t = c.team || {};
    const rank = c.curatedRank && c.curatedRank.current;
    return {
      name: t.shortDisplayName || t.displayName || t.name || "?",
      full: t.displayName || t.shortDisplayName || "?",
      abbr: t.abbreviation || "",
      logo: t.logo || (t.logos && t.logos[0] && t.logos[0].href) || "",
      score: c.score && typeof c.score === "object" ? (c.score.displayValue ?? c.score.value) : c.score, winner: !!c.winner,
      id: String(t.id || ""),
      record: c.records && c.records[0] ? c.records[0].summary : "",
      rank: rank && rank <= 25 ? rank : null,
    };
  }
  function tickets(comp) {
    for (const t of comp.tickets || []) {
      const link = (t.links || []).find(l => l.href);
      if (link) return { summary: t.summary || "", url: link.href };
    }
    return null;
  }
  // Betting lines (ESPN's sportsbook partner): spread, total and moneyline.
  function parseLines(comp) {
    const o = (comp.odds || [])[0];
    if (!o || (!o.details && o.overUnder == null)) return null;
    const close = x => (x && (x.close || x.current || x.open)) || {};
    const ps = o.pointSpread || {}, ml = o.moneyline || {}, tot = o.total || {};
    // DraftKings links: ESPN wraps DraftKings' own address (preurl) in a tracking link. Keep only the
    // DraftKings address, e.g. sportsbook.draftkings.com/event/35244438?outcomes=… (that bet in the bet slip).
    const dk = x => {
      const href = ((x || {}).link || {}).href || "";
      try {
        const u = new URL(href), pre = u.searchParams.get("preurl") || href;
        const d = new URL(pre);
        return d.protocol === "https:" && /(^|\.)draftkings\.com$/.test(d.hostname) && /^\/event\/\d+/.test(d.pathname) ? d.href : "";
      } catch { return ""; }
    };
    const links = { game: dk(o), spreadAway: dk(close(ps.away)), spreadHome: dk(close(ps.home)), over: dk(close(tot.over)), under: dk(close(tot.under)), mlAway: dk(close(ml.away)), mlHome: dk(close(ml.home)) };
    if (!links.game) links.game = (Object.values(links).find(Boolean) || "").split("?")[0];
    return {
      links,
      provider: (o.provider || {}).name || "",
      details: o.details || "",
      spread: { away: close(ps.away), home: close(ps.home) },
      total: o.overUnder != null ? String(o.overUnder) : "",
      over: close(tot.over).odds || "", under: close(tot.under).odds || "",
      ml: { away: close(ml.away).odds || (o.awayTeamOdds || {}).moneyLine || "", home: close(ml.home).odds || (o.homeTeamOdds || {}).moneyLine || "" },
    };
  }
  // Video highlights and the written recap for finished games.
  function parseHighlights(comp) {
    const vids = (comp.highlights || []).map(h => ({
      title: h.headline || h.description || "Highlights", thumb: h.thumbnail || "",
      url: ((h.links || {}).web || {}).href || "", secs: +h.duration || 0,
    })).filter(v => v.url).slice(0, 3);
    const hl = (comp.headlines || [])[0] || {};
    return { vids, recap: hl.shortLinkText || hl.description || "" };
  }
  function parseGame(e, lg) {
    const comp = (e.competitions || [{}])[0];
    const cs = comp.competitors || [];
    const home = cs.find(c => c.homeAway === "home") || cs[0] || {};
    const away = cs.find(c => c.homeAway === "away") || cs[1] || {};
    const st = ((e.status || comp.status || {}).type) || {};
    const state = st.state || "pre";
    // Scoreboards list channel "names"; team schedules list "media.shortName".
    const bc = [].concat(...(comp.broadcasts || []).map(b => b.names || (b.media && b.media.shortName ? [b.media.shortName] : [])));
    return {
      kind: "game", league: lg, id: e.id, key: `${lg}:${e.id}`, state,
      detail: st.shortDetail || st.detail || "",
      postponed: ["STATUS_POSTPONED", "STATUS_CANCELED"].includes(st.name),
      start: e.date ? new Date(e.date) : null,
      tbd: comp.timeValid === false,
      home: team(home), away: team(away),
      tv: [...new Set(bc)].join(", "),
      odds: state === "pre" ? ((comp.odds || [{}])[0] || {}).details || "" : "",
      lines: state === "pre" ? parseLines(comp) : null,
      highlights: state === "post" ? parseHighlights(comp) : null,
      venue: (comp.venue || {}).fullName || "",
      link: ((e.links || []).find(l => (l.rel || []).includes("summary")) || {}).href || "",
      tickets: state === "pre" ? tickets(comp) : null,
    };
  }
  function fighter(c) {
    const a = c.athlete || {};
    const name = a.displayName || a.fullName || a.shortName || "TBA";
    return { name, short: a.shortName || name, winner: !!c.winner, record: c.records && c.records[0] ? c.records[0].summary : "" };
  }
  function parseCard(e, lg) {
    const bouts = (e.competitions || []).filter(c => (c.competitors || []).length >= 2).map(c => {
      const st = c.status || {};
      const stt = st.type || {};
      let result = "";
      if (stt.state === "post") {
        const method = (st.result || {}).displayName || (st.result || {}).name || "";
        const rnd = st.period ? `R${st.period} ${st.displayClock || ""}`.trim() : "";
        result = [method, rnd].filter(Boolean).join(" · ");
      }
      return { a: fighter(c.competitors[0]), b: fighter(c.competitors[1]), state: stt.state || "pre",
               division: (c.type || {}).abbreviation || (c.type || {}).text || "", result };
    }).reverse();
    const states = new Set(bouts.map(b => b.state));
    const evState = ((e.status || {}).type || {}).state;
    const state = evState || (states.has("in") ? "in" : (states.size && [...states].every(s => s === "post") ? "post" : "pre"));
    const last = (e.competitions || [{}]).slice(-1)[0] || {};
    const bc = [].concat(...(e.competitions || []).flatMap(c => (c.broadcasts || []).map(b => b.names || [])));
    return {
      kind: "fight", league: lg, id: e.id, key: `${lg}:${e.id}`, state, card: e.name || e.shortName || "UFC event", bouts,
      start: e.date ? new Date(e.date) : null, tbd: false, postponed: false,
      tv: [...new Set(bc)].join(", "), venue: (last.venue || e.venue || {}).fullName || "",
      link: ((e.links || [])[0] || {}).href || "", tickets: state === "pre" ? tickets(last) : null, odds: "",
    };
  }
  // Golf: one tournament per week, with a leaderboard.
  function athlete(c) {
    const a = c.athlete || {};
    const name = a.displayName || a.fullName || a.shortName || "?";
    return { name, short: a.shortName || name, flag: (a.flag || {}).href || "", order: Number(c.order) || 999, score: c.score != null ? String(c.score) : "", winner: !!c.winner };
  }
  function eventBase(e, lg, comp, kind) {
    const st = ((comp.status || e.status || {}).type) || {};
    const evSt = ((e.status || {}).type) || {};
    const bc = [].concat(...(comp.broadcasts || []).map(b => b.names || []));
    return {
      kind, league: lg, id: e.id, key: `${lg}:${e.id}`, card: e.name || e.shortName || LEAGUE[lg].name,
      state: evSt.state || st.state || "pre", detail: st.shortDetail || st.detail || "",
      start: comp.date || e.date ? new Date(comp.date || e.date) : null, tbd: comp.timeValid === false, postponed: false,
      tv: [...new Set(bc)].join(", "), odds: "", tickets: null,
      venue: (comp.venue || e.venue || {}).fullName || (e.circuit || {}).fullName || "",
      link: ((e.links || []).find(l => (l.rel || []).includes("summary")) || (e.links || [])[0] || {}).href || "",
    };
  }
  function parseGolf(e, lg) {
    const comp = (e.competitions || [{}])[0];
    const players = (comp.competitors || []).map(athlete).sort((a, b) => a.order - b.order);
    // Position with ties ("T3") from equal scores.
    players.forEach((p, i) => {
      const tied = players.filter(q => q.score === p.score).length > 1;
      const first = players.find(q => q.score === p.score) || p;
      const n = first.order < 999 ? first.order : players.indexOf(first) + 1;
      p.pos = p.score ? (tied ? "T" : "") + n : String(i + 1);
    });
    return { ...eventBase(e, lg, comp, "golf"), players, tbd: true };
  }
  // Racing: F1 weekends have practice/qualifying/race sessions; NASCAR has the race.
  function parseRace(e, lg) {
    const comps = e.competitions || [{}];
    const label = c => ((c.type || {}).abbreviation || "").replace(/^Qual$/, "Qualifying");
    const race = comps.find(c => /^race$/i.test((c.type || {}).abbreviation || "")) || comps[comps.length - 1] || {};
    const sessions = comps.map(c => ({ name: label(c) || "Race", state: (((c.status || {}).type) || {}).state || "pre",
      start: c.date ? new Date(c.date) : null, results: (c.competitors || []).map(athlete).sort((a, b) => a.order - b.order) }));
    const ev = eventBase(e, lg, race, "race");
    const raceSt = (((race.status || {}).type) || {}).state || "pre";
    // The weekend is "live" while any session runs, and final once the race is done.
    const anyIn = sessions.some(x => x.state === "in");
    ev.state = raceSt === "post" ? "post" : anyIn || raceSt === "in" ? "in" : "pre";
    ev.players = sessions.flatMap(x => x.results).filter((p, i, a) => a.findIndex(q => q.name === p.name) === i);
    ev.sessions = sessions;
    ev.results = (sessions.find(x => /^race$/i.test(x.name)) || sessions[sessions.length - 1] || { results: [] }).results;
    return ev;
  }
  function isFav(g, favs) {
    if (!favs.size) return false;
    const names = new Set();
    if (g.kind === "golf" || g.kind === "race") {
      g.players.forEach(f => [f.name, f.short, f.name.split(" ").pop()].forEach(n => n && names.add(n.toLowerCase())));
    } else if (g.kind === "fight") {
      g.bouts.forEach(b => [b.a, b.b].forEach(f => [f.name, f.short, f.name.split(" ").pop()].forEach(n => n && names.add(n.toLowerCase()))));
    } else {
      [g.home, g.away].forEach(t => [t.abbr, t.name, t.full].forEach(n => n && names.add(n.toLowerCase())));
    }
    for (const n of names) if (favs.has(n)) return true;
    return false;
  }

  // ------------------------------------------------------ tickets / calendar
  const wanted = (setting, fav) => setting === "all" || (setting === "favorites" && fav);
  const upcoming = g => g.state === "pre" && !g.postponed && g.start;
  function ticketLink(g, fav, s) {
    if (!upcoming(g) || !wanted(s.ticket_links, fav)) return null;
    if (g.tickets && g.tickets.url) {
      const price = (g.tickets.summary.match(/\$\s?[\d,]+(?:\.\d\d)?/) || [""])[0].replace(" ", "");
      return { label: price ? `Tickets from ${price}` : "Tickets", url: g.tickets.url };
    }
    const d = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "long", day: "numeric", year: "numeric" }).format(g.start);
    const matchup = isEvent(g) ? g.card : `${g.away.full} vs ${g.home.full}`;
    return { label: "Find tickets", url: "https://www.google.com/search?q=" + encodeURIComponent(`${matchup} tickets ${d}`) };
  }
  const utcStamp = d => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  function calendarLink(g, fav, s) {
    if (!upcoming(g) || !wanted(s.calendar_links, fav)) return null;
    const title = isEvent(g) ? g.card : `${g.away.name} @ ${g.home.name}`;
    let dates;
    if (g.tbd) {
      const ny = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
      const day = ny.format(g.start).replace(/-/g, "");
      const next = ny.format(new Date(g.start.getTime() + 864e5)).replace(/-/g, "");
      dates = `${day}/${next}`;
    } else {
      dates = `${utcStamp(g.start)}/${utcStamp(new Date(g.start.getTime() + (GAME_HOURS[g.league] || 3) * 36e5))}`;
    }
    const details = [LEAGUE[g.league].name, g.tv && `TV: ${g.tv}`, g.odds && `Line: ${g.odds}`,
      g.tbd && "Start time not announced yet.", g.tickets && g.tickets.url && `Tickets: ${g.tickets.url}`, g.link].filter(Boolean).join("\n");
    const p = { action: "TEMPLATE", text: title, dates, details };
    if (g.venue) p.location = g.venue;
    return "https://calendar.google.com/calendar/render?" + qs(p);
  }

  // ==================================================== 02-shell.js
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

  // ==================================================== 03-myteams.js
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

      <details class="card set-group lt" id="lt">
        <summary id="ltBtn"><span class="sg-icon">🏆</span><span class="sg-t"><b>Leagues &amp; teams</b><span class="lt-sum" id="ltSum"></span></span><span class="chev">›</span></summary>
        <div class="sg-body lt-panel" id="ltPanel">
          <div class="search-wrap">
            <input id="teamSearch" type="search" placeholder="🔍 Find a team or player" autocomplete="off" enterkeyhint="search" aria-label="Find a team or player">
            <div class="results hidden" id="results"></div>
          </div>
          <div id="ltList" class="lt-list"></div>
          <div class="lt-foot"><button type="button" class="btn link" id="ltDone">Done</button></div>
          <p class="error hidden" id="leagueErr">Pick at least one league.</p>
        </div>
      </details>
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
        ${grp("look", "🎨", "Appearance", "Light or dark, betting links", `
          <div class="theme-pick" role="group" aria-label="Appearance">
            ${[["system", "System", "linear-gradient(135deg,#fff 50%,#1b1b1f 50%)"], ["light", "Light", "#fff"], ["dark", "Dark", "#1b1b1f"]].map(([k, label, bg]) =>
              `<button type="button" data-theme-pick="${k}" aria-pressed="${(d.theme || "system") === k}"><span class="sw" style="background:${bg}"></span>${label}</button>`).join("")}
          </div>
          <p class="hint">System matches your phone's light or dark setting. Saves right away.</p>
          ${first ? "" : `<div class="switch-row"><div class="txt"><div>DraftKings links on betting lines</div><span class="small muted">"Open game in DraftKings" and tappable lines on game pages. Saves right away.</span></div>
            <label class="switch"><input type="checkbox" id="betting_links" ${d.betting_links !== false ? "checked" : ""} aria-label="DraftKings links on betting lines"><span></span></label></div>`}`)}
        ${grp("account", "👤", "Account", esc(state.user.email), `
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="btn" id="setpw">Set or change password</button>
            <button class="btn" id="signout">Sign out</button>
            ${first ? "" : `<button class="btn danger" id="remove">Delete my settings</button>`}
          </div>`)}
      </div>

      <div class="savebar${mode === "teams" && !first ? " hidden" : ""}" id="saveBar"><button class="btn primary block" id="save">${first ? "Start my daily email" : "Save changes"}</button></div>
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

    // simple fields
    // On My Teams, leagues, teams and players save as you tap: "Save changes" only shows once you edit your name.
    view.querySelector("#name").oninput = e => {
      d.name = e.target.value;
      if (mode === "teams" && !first) view.querySelector("#saveBar").classList.toggle("hidden", String(d.name).trim() === String((state.sub || {}).name || "").trim());
    };
    ["timezone", "ticket_links", "calendar_links", "email_frequency", "email_style"].forEach(id => view.querySelector("#" + id).onchange = e => d[id] = e.target.value);
    ["active", "calendar_attachment", "favorites_only_headlines"].forEach(id => view.querySelector("#" + id).onchange = e => d[id] = e.target.checked);
    ["reminder_minutes", "headlines_per_league"].forEach(id => view.querySelector("#" + id).oninput = e => d[id] = e.target.value);
    if (PUSH_ON) wireNotify(view, d);
    wireLT(first);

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
    const bl = view.querySelector("#betting_links");
    if (bl) bl.onchange = async () => {
      d.betting_links = bl.checked;
      const { error } = await sb.from("subscribers").update({ betting_links: bl.checked }).eq("id", state.user.id);
      if (error) { bl.checked = !bl.checked; d.betting_links = bl.checked; toast("Couldn't save. Try again."); return; }
      state.sub.betting_links = bl.checked; toast(bl.checked ? "DraftKings links on" : "DraftKings links off");
    };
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

  // Add a favorite. If it's from a sport that isn't checked, check it (with Undo). Saves right away once the
  // account exists (first-time setup still saves with the button at the bottom).
  function addFavorite(name, league) {
    const d = state.draft;
    name = String(name || "").trim().slice(0, 60);
    if (!name) return;
    if (d.favorite_teams.some(t => t.toLowerCase() === name.toLowerCase())) { toast(`${name} is already a favorite`); return; }
    if (d.favorite_teams.length >= 60) { toast("That's the limit of 60 favorites"); return; }
    const turnOn = league && LEAGUE[league] && !d.leagues.includes(league) ? league : null;
    d.favorite_teams.push(name);
    if (turnOn) {
      d.leagues = LEAGUES.map(l => l.key).filter(x => x === turnOn || d.leagues.includes(x));
      const le = document.getElementById("leagueErr"); if (le) le.classList.add("hidden");
    }
    paintLT();
    const s = document.getElementById("teamSearch");
    if (s && s.value) { s.value = ""; paintResults(""); }
    const undo = () => {
      d.favorite_teams = d.favorite_teams.filter(t => t !== name);
      if (turnOn) d.leagues = d.leagues.filter(x => x !== turnOn);
      paintLT(); saveFavs();
    };
    saveFavs().then(ok => {
      if (!ok && state.sub) return;
      toastUndo(turnOn ? `★ ${name} added · turned on ${LEAGUE[turnOn].name}` : `★ ${name} added`, undo);
    });
  }
  // Schedule tab: forget loaded schedules and standings so they reload for the new leagues and teams
  // (keeps which view you were on). Setting state.sched to null broke the Schedule tab.
  function resetSched() {
    const old = state.sched || {};
    state.sched = { view: old.view || "schedule", inited: old.inited, teams: {}, standings: {}, showAll: old.showAll || {}, full: {}, loading: false };
  }
  // Favorites and leagues save on their own (no Save button needed) once the account exists.
  async function saveFavs() {
    if (!state.sub) return true;   // first-time setup: the Save button creates the account
    const d = state.draft;
    if (!d.leagues.length) return false;
    const { error } = await sb.from("subscribers").update({ favorite_teams: d.favorite_teams, leagues: d.leagues }).eq("id", state.user.id);
    if (error) { toast("Couldn't save: " + error.message); return false; }
    state.sub.favorite_teams = [...d.favorite_teams]; state.sub.leagues = [...d.leagues];
    state.days = {}; resetSched();   // Games and Schedule pick up the change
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
  // ---- Leagues & teams: one dropdown for leagues, the favorites in each, and followed players.
  // Closed: a summary (leagues / teams / players). Open: leagues grouped Pro / College / Golf, racing, fighting;
  // each checked league holds its favorites, followed players (last game, injury, alert choice), one-tap
  // "stars" from your teams, quick picks (golf, UFC, racing) and "＋ Add a team". Leagues you uncheck keep
  // their favorites saved (hidden) until you check them again.
  const COLLEGE = new Set(["cfb", "cbb", "chk"]);
  const LT_GROUPS = [["Pro", k => !COLLEGE.has(k) && !isPeople(k)], ["College", k => COLLEGE.has(k)], ["Golf, racing, fighting", k => isPeople(k)]];
  const LG_SHORT = { cfb: "CFB", cbb: "CBB", chk: "College hockey", pga: "Golf", f1: "F1", nascar: "NASCAR" };
  const PLAYER_LEAGUES = new Set(["nfl", "nba", "nhl", "mlb", "cfb", "cbb", "chk"]);   // leagues the teams function has player lines for
  const ltState = () => (state.lt = state.lt || { open: false, add: "", conf: "", lines: {}, stars: {}, asked: {} });
  const sameName = (t, n) => [t.name, t.nick, t.short, t.abbr].some(x => x && x.toLowerCase() === n);
  const favTeam = (name, k) => { const n = name.toLowerCase(); return (state.teams[k] || []).find(t => sameName(t, n)); };
  // A school can be a favorite in three college sports; a name in no list we have shows under "Other favorites".
  const favLeagues = name => LEAGUES.map(l => l.key).filter(k => favTeam(name, k));
  const allLoaded = () => LEAGUES.every(l => state.teams[l.key]);
  function shortFav(name) {
    for (const l of LEAGUES) {
      const t = favTeam(name, l.key);
      if (t) return isPeople(l.key) ? name.split(" ").slice(-1)[0] : t.nick || t.short || name;
    }
    return name.split(" ").slice(-1)[0];
  }
  const lastName = n => String(n || "").split(" ").slice(1).join(" ") || n;
  const more = (arr, n = 3) => arr.length ? arr.slice(0, n).join(", ") + (arr.length > n ? ` +${arr.length - n}` : "") : "";
  // Favorites you can see: in a checked league, or not found in any list (shown under "Other").
  const visibleFavs = d => d.favorite_teams.filter(n => { const ls = favLeagues(n); return !allLoaded() || !ls.length || ls.some(k => d.leagues.includes(k)); });
  function paintLTSummary() {
    const box = document.getElementById("ltSum");
    if (!box) return;
    const d = state.draft, pl = state.sub ? myPlayers().filter(p => d.leagues.includes(p.league)) : [];
    const teams = more(visibleFavs(d).map(shortFav)), players = more(pl.map(p => lastName(p.name)));
    box.innerHTML = `<span class="small muted">${esc(more(d.leagues.map(k => LG_SHORT[k] || LEAGUE[k].name)) || "Pick your leagues")}</span>`
      + `<span class="small muted">${esc(teams || "No favorite teams yet")}</span>`
      + (players ? `<span class="small muted">★ ${esc(players)}</span>` : "");
  }
  function paintLT() {
    paintLTSummary();
    const det = document.getElementById("lt");
    if (!det) return;
    const L = ltState();
    if (det.open !== L.open) det.open = L.open;
    if (L.open) paintLTList();
  }
  const ltAvatar = (p, line) => {
    const c = line && /^[0-9a-f]{6}$/i.test(line.color || "") ? `#${line.color}` : "";
    const txt = (line && line.jersey) || String(p.name || "?").split(" ").map(w => w[0]).join("").slice(0, 2);
    return `<span class="lt-av" ${c ? `style="background:${c};color:#fff"` : ""}>${esc(txt)}</span>`;
  };
  function lineText(ln) {
    if (!ln || !ln.last) return "";
    const when = ln.last.date ? new Date(ln.last.date).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
    return [ln.last.line || "No stats", `${ln.last.result ? ln.last.result + " " : ""}${ln.last.vs}`, when].filter(Boolean).join(" · ");
  }
  // Redraw the open list without moving it: whatever row was on screen (the one you tapped, or the first
  // visible league) stays at the same spot, so the page never jumps under your finger.
  function paintLTList() {
    const box = document.getElementById("ltList");
    if (!box) return;
    const rows = [...box.querySelectorAll("[data-lt-lg]")];
    const tapped = ltState().tapped && box.querySelector(`[data-lt-lg="${ltState().tapped}"]`);
    const anchor = tapped || rows.find(r => r.getBoundingClientRect().top >= 0) || null;
    const key = anchor && anchor.dataset.ltLg, top = anchor ? anchor.getBoundingClientRect().top : 0;
    ltState().tapped = "";
    paintLTListNow(box);
    if (key) { const again = box.querySelector(`[data-lt-lg="${key}"]`); if (again) window.scrollBy(0, again.getBoundingClientRect().top - top); }
  }
  function paintLTListNow(box) {
    const d = state.draft, L = ltState(), signedUp = !!state.sub;
    if (!allLoaded()) {
      box.innerHTML = `<div class="row small muted">Loading leagues…</div>`;
      loadTeams(LEAGUES.map(l => l.key)).then(() => { if (ltState().open) paintLT(); });
      return;
    }
    const chosen = new Set(d.favorite_teams.map(t => t.toLowerCase()));
    const word = k => isPeople(k) ? PEOPLE[LEAGUE[k].kind] : "team";
    const an = w => (/^[aeiou]/i.test(w) ? "an " : "a ") + w;
    const leagueBlock = k => {
      const on = d.leagues.includes(k);
      const row = `<button type="button" class="lt-lg ${on ? "on" : ""}" role="checkbox" aria-checked="${on}" data-lt-lg="${k}"><span>${esc(LEAGUE[k].name)}</span><span class="lt-box" aria-hidden="true">${on ? "✓" : ""}</span></button>`;
      if (!on) return row;
      const favs = d.favorite_teams.filter(n => favLeagues(n).includes(k));
      const favRows = favs.map(n => { const t = favTeam(n, k) || {};
        return `<div class="lt-item">${t.logo && !isPeople(k) ? `<img class="logo" src="${esc(t.logo)}" alt="" loading="lazy">` : `<span class="logo sport-ic">${SPORT_IC[LEAGUE[k].kind || k] || "★"}</span>`}<span class="lt-nm">${esc(n)}</span>
          <button type="button" class="lt-x" data-lt-rm="${esc(n)}" aria-label="Remove ${esc(n)}">✕</button></div>`; }).join("");
      let extra = "";
      if (isPeople(k)) {
        const q = QUICK.find(x => x[0] === k), picks = ((state.featured || {})[k] || []).filter(n => !chosen.has(n.toLowerCase())).slice(0, 6);
        if (picks.length) extra += `<div class="lt-sub">Quick picks${q ? ` · ${esc(q[2])}` : ""}</div><div class="lt-chips">${picks.map(n => `<button type="button" class="lt-chip" data-lt-qp="${k}" data-name="${esc(n)}">＋ ${esc(n)}</button>`).join("")}</div>`;
      } else if (signedUp) {
        const mine = myPlayers().filter(p => p.league === k);
        if (mine.length) extra += `<div class="lt-sub">Players you follow</div>` + mine.map(p => {
          const ln = L.lines[`${k}:${p.id}`], inj = ln && ln.injury, mode = p.alerts || "big";
          return `<div class="lt-item lt-pl">${ltAvatar(p, ln)}<span class="lt-nm">${playerLink(k, { id: p.id, displayName: p.name }, p.name)}${inj ? ` <span class="inj ${/out|reserve/i.test(inj) ? "out" : /doubt/i.test(inj) ? "doubt" : "q"}">${esc(inj)}</span>` : ""}
              <span class="small muted lt-line">${esc(lineText(ln) || p.team || "")}</span>
              <label class="lt-alert-wrap"><span aria-hidden="true">🔔</span><select class="lt-alert" data-lt-alert="${esc(k)}:${esc(p.id)}" aria-label="Alerts for ${esc(p.name)}">${[["big", "Alerts after big games"], ["all", "Alert after every game"], ["off", "No alerts"]].map(([v, l]) => `<option value="${v}" ${mode === v ? "selected" : ""}>${l}</option>`).join("")}</select></label></span>
            <button type="button" class="lt-x" data-lt-unf="${esc(k)}:${esc(p.id)}" aria-label="Stop following ${esc(p.name)}">✕</button></div>`;
        }).join("");
        const stars = favs.flatMap(n => { const t = favTeam(n, k); return t && t.id ? (L.stars[`${k}:${t.id}`] || []).map(x => ({ ...x, team: t })) : []; })
          .filter(x => !followingPlayer(k, x.id)).slice(0, 6);
        if (stars.length) extra += `<div class="lt-sub">Stars on your ${favs.length === 1 ? esc(shortFav(favs[0])) : "teams"}</div><div class="lt-chips">${stars.map(x =>
          `<button type="button" class="lt-chip" data-lt-star="${esc(k)}:${esc(x.id)}" data-name="${esc(x.name)}" data-team-id="${esc(x.team.id)}" data-team="${esc(x.team.name)}">＋ ${esc(x.name)} <span class="muted">${esc(x.stat || x.pos || "")}</span></button>`).join("")}</div>`;
      }
      // "＋ Add a team": a list for just this league (college: pick a conference first).
      let add = `<button type="button" class="lt-add" data-lt-add="${k}">＋ Add ${an(word(k))}</button>`;
      if (L.add === k) {
        const confs = state.confs[k] || [], conf = confs.includes(L.conf) ? L.conf : "";
        const list = [...(state.teams[k] || [])].filter(t => !conf || t.conf === conf).sort((a, b) => a.name.localeCompare(b.name));
        add = `<div class="lt-addbox">${confs.length ? `<select id="ltConf" aria-label="Conference"><option value="">All ${COLLEGE.has(k) ? "conferences" : "divisions"}</option>${confs.map(c => `<option value="${esc(c)}" ${c === conf ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>` : ""}
          <select id="ltPick" data-league="${k}" aria-label="Choose ${an(word(k))}"><option value="">＋ Choose ${an(word(k))}…</option>${list.map(t => `<option value="${esc(t.name)}" ${chosen.has(t.name.toLowerCase()) ? "disabled" : ""}>${esc(t.name)}${chosen.has(t.name.toLowerCase()) ? " ★" : ""}</option>`).join("")}</select>
          <button type="button" class="btn link small" data-lt-add="">Cancel</button></div>`;
      }
      return row + `<div class="lt-nest">${favRows}${extra}${add}</div>`;
    };
    const other = d.favorite_teams.filter(n => !favLeagues(n).length);
    box.innerHTML = LT_GROUPS.map(([label, test]) => `<div class="lt-grp">${esc(label)}</div>${LEAGUES.map(l => l.key).filter(test).map(leagueBlock).join("")}`).join("")
      + (other.length ? `<div class="lt-grp">Other favorites</div><div class="lt-nest">${other.map(n => `<div class="lt-item"><span class="logo sport-ic">★</span><span class="lt-nm">${esc(n)}</span><button type="button" class="lt-x" data-lt-rm="${esc(n)}" aria-label="Remove ${esc(n)}">✕</button></div>`).join("")}</div>` : "");
    wireLTList(box);
    loadLTExtras();
  }
  function wireLTList(box) {
    const d = state.draft, L = ltState();
    const mark = el => { const blk = el.closest("[data-lt-lg]") || (el.closest(".lt-nest") || {}).previousElementSibling; if (blk && blk.dataset) L.tapped = blk.dataset.ltLg || ""; };
    box.addEventListener("click", e => mark(e.target), true);
    box.addEventListener("change", e => mark(e.target), true);
    box.querySelectorAll("[data-lt-lg]").forEach(b => b.onclick = () => {
      const k = b.dataset.ltLg, on = d.leagues.includes(k);
      if (on && d.leagues.length === 1) { toast("Keep at least one league"); return; }
      d.leagues = on ? d.leagues.filter(x => x !== k) : LEAGUES.map(l => l.key).filter(x => x === k || d.leagues.includes(x));
      if (L.add === k) L.add = "";
      document.getElementById("leagueErr").classList.add("hidden");
      paintLT(); saveFavs();
    });
    box.querySelectorAll("[data-lt-rm]").forEach(b => b.onclick = () => {
      const name = b.dataset.ltRm, i = d.favorite_teams.indexOf(name);
      if (i < 0) return;
      d.favorite_teams.splice(i, 1); paintLT();
      saveFavs().then(ok => ok && toastUndo(`Removed ${name}`, () => { if (!d.favorite_teams.includes(name)) d.favorite_teams.splice(Math.min(i, d.favorite_teams.length), 0, name); paintLT(); saveFavs(); }));
    });
    box.querySelectorAll("[data-lt-qp]").forEach(b => b.onclick = () => addFavorite(b.dataset.name, b.dataset.ltQp));
    box.querySelectorAll("[data-lt-add]").forEach(b => b.onclick = () => { L.add = b.dataset.ltAdd; L.conf = ""; paintLTList(); const s = document.getElementById("ltPick"); if (s) s.focus(); });
    const conf = box.querySelector("#ltConf"); if (conf) conf.onchange = () => { L.conf = conf.value; paintLTList(); };
    const pick = box.querySelector("#ltPick"); if (pick) pick.onchange = () => { if (pick.value) { L.add = ""; addFavorite(pick.value, pick.dataset.league); } };
    box.querySelectorAll("[data-lt-star]").forEach(b => b.onclick = async () => {
      const [league, id] = b.dataset.ltStar.split(":");
      b.disabled = true;
      await toggleFollowPlayer({ league, id, name: b.dataset.name, team_id: b.dataset.teamId, team: b.dataset.team });
      paintLT();
    });
    box.querySelectorAll("[data-lt-unf]").forEach(b => b.onclick = async () => {
      const [league, id] = b.dataset.ltUnf.split(":"), p = myPlayers().find(x => x.league === league && String(x.id) === id);
      if (!p) return;
      b.disabled = true;
      if (await toggleFollowPlayer({ ...p }) === false) toastUndo(`Stopped following ${p.name}`, async () => { await setMyPlayers([...myPlayers(), p]); paintLT(); });
      paintLT();
    });
    box.querySelectorAll("[data-lt-alert]").forEach(sel => sel.onchange = async () => {
      const [league, id] = sel.dataset.ltAlert.split(":");
      const list = myPlayers().map(p => p.league === league && String(p.id) === id ? { ...p, alerts: sel.value } : p);
      const p = list.find(x => x.league === league && String(x.id) === id);
      if (await setMyPlayers(list)) toast(sel.value === "off" ? `No alerts for ${p.name}` : sel.value === "all" ? `${p.name}: a line after every game` : `${p.name}: alerts after big games`);
      paintLT();
    });
  }
  // Player lines (last game, injury) and team stars come from the teams function, a few lines each.
  function loadLTExtras() {
    if (!state.sub) return;
    const d = state.draft, L = ltState(), jobs = [];
    for (const k of d.leagues.filter(x => PLAYER_LEAGUES.has(x))) {
      const ids = myPlayers().filter(p => p.league === k && !L.asked[`pl:${k}:${p.id}`]).map(p => String(p.id));
      for (let i = 0; i < ids.length; i += 12) {
        const chunk = ids.slice(i, i + 12); chunk.forEach(id => L.asked[`pl:${k}:${id}`] = true);
        jobs.push(getJSON(`${FN()}/teams?league=${k}&players=${chunk.join(",")}`).then(j => { for (const p of j.players || []) L.lines[`${k}:${p.id}`] = p; }).catch(() => {}));
      }
      for (const n of d.favorite_teams) {
        const t = favTeam(n, k);
        if (!t || !t.id || L.asked[`st:${k}:${t.id}`]) continue;
        L.asked[`st:${k}:${t.id}`] = true;
        jobs.push(getJSON(`${FN()}/teams?league=${k}&stars=${t.id}`).then(j => { L.stars[`${k}:${t.id}`] = j.stars || []; }).catch(() => {}));
      }
    }
    if (jobs.length) Promise.all(jobs).then(() => { if (ltState().open && document.getElementById("ltList")) paintLTList(); });
  }
  function wireLT(first) {
    const L = ltState();
    if (first) L.open = true;   // first-time setup: open, so nobody misses picking leagues
    // Opens and closes like the Settings sections (tap the card; Done at the bottom closes it too).
    const det = document.getElementById("lt");
    det.addEventListener("toggle", () => { if (det.open === L.open) return; L.open = det.open; if (!det.open) L.add = ""; paintLT(); });
    document.getElementById("ltDone").onclick = () => { L.open = false; L.add = ""; paintLT(); det.scrollIntoView({ block: "nearest" }); document.getElementById("ltBtn").focus(); };
    const search = document.getElementById("teamSearch");
    search.oninput = () => paintResults(search.value);
    search.onfocus = () => loadTeams(LEAGUES.map(l => l.key)).then(() => paintResults(search.value));   // every sport, not just checked ones
    search.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); const b = document.querySelector("#results button"); if (b) b.click(); } };
    paintLT();
    // The summary's short names need the team lists: load your leagues' lists in the background.
    if (!allLoaded()) loadTeams(state.draft.leagues).then(paintLTSummary);
  }
  // ESPN search result -> our league key (team sports), e.g. "nhl".
  const slugToLeague = slug => Object.keys(LEAGUE).find(k => !isPeople(k) && LEAGUE[k].path && LEAGUE[k].path.split("/").pop() === slug);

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
      const extra = found.filter(f => !f.player && !seen.has(f.name.toLowerCase())).slice(0, 10);
      const players = state.sub ? found.filter(f => f.player).slice(0, 8) : [];
      if (!extra.length && !players.length) return;
      if (!hits.length) box.innerHTML = "";
      box.insertAdjacentHTML("beforeend", extra.map((f, i) => `<button type="button" data-espn="${i}"><span class="logo sport-ic">${SPORT_IC[LEAGUE[f.league].kind] || "★"}</span><span>${esc(f.name)}</span><span class="lg">${esc(LEAGUE[f.league].name)}${d.leagues.includes(f.league) ? "" : " · turns it on"}</span></button>`).join("")
        + (players.length ? `<div class="lt-sub res-sub">Players</div>` + players.map((f, i) => `<button type="button" data-espnpl="${i}"><span class="logo sport-ic">${SPORT_IC[f.league] || "★"}</span><span>${esc(f.name)}</span><span class="lg">${esc([f.team, LEAGUE[f.league].name].filter(Boolean).join(" · "))}${d.leagues.includes(f.league) ? "" : " · turns it on"} · ${followingPlayer(f.league, f.id) ? "★ Following" : "☆ Follow"}</span></button>`).join("") : ""));
      box.querySelectorAll("[data-espn]").forEach(b => b.onclick = () => addFavorite(extra[+b.dataset.espn].name, extra[+b.dataset.espn].league));
      box.querySelectorAll("[data-espnpl]").forEach(b => b.onclick = async () => {
        const f = players[+b.dataset.espnpl], wasOn = followingPlayer(f.league, f.id);
        b.disabled = true;
        const r = await toggleFollowPlayer({ league: f.league, id: f.id, name: f.name, team: f.team });
        if (r !== null && !wasOn) { const s2 = document.getElementById("teamSearch"); if (s2) { s2.value = ""; paintResults(""); } }
        b.disabled = false; paintLT();
      });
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
          if (lg && c.displayName) { out.push({ name: c.displayName, league: lg }); continue; }
          // Team-sport players: followed (☆), not favorites.
          const tl = c.type === "player" && slugToLeague(c.defaultLeagueSlug || c.league || ""), pid = ((/a:(\d+)/.exec(c.uid || "")) || [])[1];
          if (tl && pid && c.displayName && !out.some(o => o.player && o.id === pid)) out.push({ player: true, name: c.displayName, league: tl, id: pid, team: c.subtitle || "" });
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

  // After following / unfollowing a player anywhere (rosters, player pages): refresh Leagues & teams.
  function repaintPlayersList() { if (document.getElementById("lt")) paintLT(); }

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

  // ==================================================== 04-admin.js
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
    const list = state.admin.invites || [];
    const link = c => `${location.origin}${location.pathname}#invite=${c}`;
    return `
      <h2>New invite link</h2>
      <div class="card inv-new">
        <p class="small">Anyone who opens the link gets a sign-up screen with your note. They pick their own teams after signing up.</p>
        <input id="invNote" maxlength="80" placeholder="Note they'll see (optional), e.g. “Join our Vikings chat!”">
        <button class="btn primary block" type="button" id="invMake">Create invite link</button>
      </div>
      <h2>Your invite links</h2>
      ${list.length ? `<div class="card">${list.map(i => `<div class="row inv-row ${i.active ? "" : "off"}">
          <div class="inv-main"><div><b>${esc(i.note || "Invite")}</b> ${i.active ? "" : `<span class="atag">turned off</span>`}</div>
            <div class="small muted">${i.uses} sign-up${i.uses === 1 ? "" : "s"} · made ${esc(new Date(i.created_at).toLocaleDateString([], { month: "short", day: "numeric" }))}</div></div>
          ${i.active ? `<div class="inv-btns"><button class="btn" type="button" data-inv-share="${esc(link(i.code))}">Share</button><button class="btn link small" type="button" data-inv-off="${esc(i.code)}">Turn off</button></div>` : ""}
        </div>`).join("")}</div>` : `<div class="empty">No invite links yet.</div>`}`;
  }
  function wireInvites(box) {
    const a = state.admin, s = state.sub;
    const mk = box.querySelector("#invMake");
    if (mk) mk.onclick = async () => {
      mk.disabled = true;
      const { data, error } = await sb.rpc("admin_invites", { action: "create", payload: { note: box.querySelector("#invNote").value.trim(), leagues: s.leagues } });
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

  // ==================================================== 05-pages.js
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

  // ==================================================== 05b-player.js
  // ------------------------------------------------------------ player pages
  // ESPN's athlete data: /athletes/{id} (bio, injuries) and /athletes/{id}/overview (stats, game log, latest note).
  // No photos: a jersey number in a team-colored circle stands in for one.
  const ATHLETE = "https://site.web.api.espn.com/apis/common/v3/sports";
  state.playerPages = {};
  function openPlayer(key, name = "") {
    const [league, id] = key.split(":");
    if (!LEAGUE[league] || !/^\d{1,12}$/.test(id || "")) return;
    const again = state.tab === "player";
    // Back button label: the game ("Falcons @ Vikings") or team you came from.
    let fromTitle = "Back";
    if (state.tab === "game" && state.gameView) {
      const cs = ((((state.gamePages[`${state.gameView.league}:${state.gameView.id}`] || {}).data || {}).header || {}).competitions || [{}])[0].competitors || [];
      const nm = h => { const t = (cs.find(c => c.homeAway === h) || {}).team || {}; return t.shortDisplayName || t.name || t.abbreviation || (t.displayName || "").split(" ").pop(); };
      fromTitle = nm("away") && nm("home") ? `${nm("away")} @ ${nm("home")}` : "Game";
    } else if (state.tab === "team" && state.teamView) fromTitle = ((((state.teamPages[`${state.teamView.league}:${state.teamView.id}`] || {}).data || {}).team || {}).short) || "Team";
    state.playerView = { league, id, name,
      from: again ? (state.playerView || {}).from : state.tab, fromTitle: again ? (state.playerView || {}).fromTitle : fromTitle,
      y: again ? (state.playerView || {}).y : window.scrollY, split: 0, allStats: false };
    state.tab = "player"; renderApp(); window.scrollTo(0, 0);
  }
  $app.addEventListener("click", e => {
    const p = e.target.closest("[data-player]");
    if (p) { e.preventDefault(); e.stopPropagation(); openPlayer(p.dataset.player, p.dataset.name || p.textContent.trim()); }
  }, true);
  // ---- Following players (any team): saved on your profile as favorite_players [{league, id, name, team_id, team}].
  // After each game, the alert checker sends a "big game" alert for them (see server/notify.ts bigGameLine).
  const myPlayers = () => (state.sub && Array.isArray(state.sub.favorite_players) ? state.sub.favorite_players : []);
  const followingPlayer = (league, id) => myPlayers().some(p => p.league === league && String(p.id) === String(id));
  async function setMyPlayers(list) {
    const prev = myPlayers();
    state.sub.favorite_players = list; if (state.draft) state.draft.favorite_players = list;
    const { error } = await sb.from("subscribers").update({ favorite_players: list }).eq("id", state.user.id);
    if (error) { state.sub.favorite_players = prev; if (state.draft) state.draft.favorite_players = prev; toast("Couldn't save that. Try again."); return false; }
    return true;
  }
  // p = { league, id, name, team_id?, team? }. Without a team id, look it up (ESPN's player data has the current team).
  async function toggleFollowPlayer(p) {
    const on = !followingPlayer(p.league, p.id);
    if (on && myPlayers().length >= 50) { toast("You can follow up to 50 players."); return null; }
    if (on && !p.team_id) {
      try {
        const a = (await getJSON(`${ATHLETE}/${LEAGUE[p.league].path}/athletes/${encodeURIComponent(p.id)}`)).athlete || {};
        p = { ...p, name: p.name || a.displayName || "", team_id: String((a.team || {}).id || ""), team: (a.team || {}).displayName || p.team || "" };
      } catch { /* follow anyway; the alert needs the team, so say so */ }
      if (!p.team_id) { toast("Couldn't find that player's team. Try again later."); return null; }
    }
    const list = on ? [...myPlayers(), { league: p.league, id: String(p.id), name: p.name, team_id: String(p.team_id), team: p.team || "" }]
      : myPlayers().filter(x => !(x.league === p.league && String(x.id) === String(p.id)));
    if (!(await setMyPlayers(list))) return null;
    // A player in a league you don't follow: turn that league on, so the player has a home in My Teams.
    let turned = "";
    const cur = (state.draft || state.sub).leagues || [];
    if (on && LEAGUE[p.league] && !cur.includes(p.league)) {
      const lg = LEAGUES.map(l => l.key).filter(x => x === p.league || cur.includes(x));
      const { error } = await sb.from("subscribers").update({ leagues: lg }).eq("id", state.user.id);
      if (!error) { state.sub.leagues = [...lg]; if (state.draft) state.draft.leagues = [...lg]; state.days = {}; resetSched(); turned = LEAGUE[p.league].name; }
    }
    toast(on ? `⭐ Following ${p.name}${turned ? ` · turned on ${turned}` : ""}. You'll get an alert after a big game.` : `Stopped following ${p.name}`);
    document.querySelectorAll(`[data-follow="${CSS.escape(p.league + ":" + p.id)}"]`).forEach(b => paintFollowBtn(b, on));
    if (typeof repaintPlayersList === "function") repaintPlayersList();
    return on;
  }
  function paintFollowBtn(b, on) {
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", `${on ? "Stop following" : "Follow"} ${b.dataset.name || "player"}`);
    b.innerHTML = b.classList.contains("pp-follow") ? (on ? "★ Following" : "☆ Follow") : (on ? "★" : "☆");
  }
  // A star button. `big` = the player page's "☆ Follow" button.
  const followBtn = (league, id, name, teamId, team, big) => `<button type="button" class="${big ? "pp-follow" : "pl-star"}" data-follow="${esc(league)}:${esc(String(id))}"
      data-name="${esc(name)}" data-team-id="${esc(String(teamId || ""))}" data-team="${esc(team || "")}" aria-pressed="${followingPlayer(league, id)}"
      aria-label="${followingPlayer(league, id) ? "Stop following" : "Follow"} ${esc(name)}">${big ? (followingPlayer(league, id) ? "★ Following" : "☆ Follow") : (followingPlayer(league, id) ? "★" : "☆")}</button>`;
  $app.addEventListener("click", e => {
    const b = e.target.closest("[data-follow]");
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const [league, id] = b.dataset.follow.split(":");
    b.disabled = true;
    toggleFollowPlayer({ league, id, name: b.dataset.name, team_id: b.dataset.teamId, team: b.dataset.team }).finally(() => { b.disabled = false; });
  }, true);
  // A tappable name (blue, with ›) for a player with an ESPN id.
  const playerLink = (league, a, label) => a && a.id && LEAGUE[league]
    ? `<button type="button" class="pl-link" data-player="${esc(league)}:${esc(String(a.id))}" data-name="${esc(a.displayName || label || "")}">${esc(label)}</button>`
    : esc(label);
  async function loadPlayerPage(force) {
    const v = state.playerView, key = `${v.league}:${v.id}`, cur = state.playerPages[key];
    if (cur && (cur.loading || (!force && Date.now() - cur.at < 5 * 60e3))) return;
    state.playerPages[key] = { ...(cur || {}), loading: true };
    const r = document.getElementById("refresh"); if (r) r.classList.add("spin");
    try {
      const base = `${ATHLETE}/${LEAGUE[v.league].path}/athletes/${encodeURIComponent(v.id)}`;
      const [bio, ov] = await Promise.all([getJSON(base), getJSON(`${base}/overview`).catch(() => ({}))]);
      state.playerPages[key] = { at: Date.now(), bio: bio.athlete || {}, ov: ov || {} };
    } catch (err) { state.playerPages[key] = { ...(cur || {}), at: Date.now(), loading: false, err: String(err.message || err) }; }
    if (state.tab === "player" && state.playerView && `${state.playerView.league}:${state.playerView.id}` === key) paintPlayerPage();
  }
  function renderPlayerPage() {
    const v = state.playerView;
    document.getElementById("view").innerHTML = `
      <header class="top sticky-top brand-head">
        <div><button class="btn link back" type="button" id="playerBack">‹ ${esc((v.fromTitle || "Back").trim().slice(0, 32))}</button></div>
        <button class="icon-btn" id="refresh" aria-label="Refresh">${ICON.refresh}</button>
      </header>
      <div id="playerPage"><div class="empty">Loading ${esc(v.name || "player")}…</div></div>`;
    document.getElementById("playerBack").onclick = () => { state.tab = v.from || "today"; renderApp(); restoreScroll(v.y); };
    document.getElementById("refresh").onclick = () => loadPlayerPage(true);
    paintPlayerPage();
    loadPlayerPage(false);
  }
  // Which stats to show in the game log: the first three of these the sport has.
  const LOG_PICK = ["G", "A", "PTS", "REB", "AST", "SV", "GA", "SV%", "REC", "C/ATT", "CMP", "CAR", "YDS", "TD", "INT", "TOT", "SACK", "H", "HR", "RBI", "IP", "ER", "K", "MIN"];
  // The 6 headline stats (in ESPN's order): the first 6 of these the player has. "All stats" shows the rest.
  const GRID_PICK = ["PTS", "REB", "AST", "FG%", "3P%", "STL", "G", "A", "+/-", "W", "GAA", "SV%", "SO", "CMP", "ATT", "YDS", "TD", "INT", "RTG",
    "REC", "TGTS", "AVG", "LNG", "CAR", "TOT", "SOLO", "SACK", "FF", "H", "HR", "RBI", "R", "AB", "OBP", "L", "ERA", "SV", "IP", "WHIP", "BB", "GP", "MIN", "S"];
  const splitName = n => /regular/i.test(n) ? "Season" : /last/i.test(n) ? "Last 5" : /career/i.test(n) ? "Career" : /post/i.test(n) ? "Playoffs" : n;
  function paintPlayerPage() {
    const box = document.getElementById("playerPage");
    if (!box) return;
    const v = state.playerView, d = state.playerPages[`${v.league}:${v.id}`];
    const r = document.getElementById("refresh"); if (r && d && !d.loading) r.classList.remove("spin");
    if (!d || !d.bio) { if (d && d.err) box.innerHTML = `<div class="empty">Couldn't load this player. Tap ↻ to try again.</div>`; return; }
    const a = d.bio, ov = d.ov || {}, team = a.team || {};
    const color = team.color ? `#${String(team.color).replace(/[^0-9a-f]/gi, "").slice(0, 6)}` : "var(--accent)";
    const inj = (a.injuries || [])[0];
    const injDetail = inj ? [inj.details && (inj.details.type || inj.details.detail), inj.details && inj.details.returnDate ? `expected back ${new Date(inj.details.returnDate).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}` : ""].filter(Boolean).join(" · ") : "";
    const status = inj ? inj.status || (a.status || {}).name : (a.status || {}).name || "";
    const bad = inj && /out|reserve|doubt|question|day-to-day|suspend/i.test(inj.status || "");
    const facts = [a.age ? `Age ${a.age}` : "", a.displayHeight, a.displayWeight, (a.college || {}).name || (a.birthPlace && a.birthPlace.country !== "USA" ? a.birthPlace.country : "")].filter(Boolean);
    // Stats: season / last games / career (ESPN's projections left out).
    const st = ov.statistics || {}, splits = (st.splits || []).filter(s => !/project/i.test(s.displayName || ""));
    const si = Math.min(v.split || 0, Math.max(0, splits.length - 1)), sp = splits[si];
    const labels = st.labels || [], names = st.displayNames || st.names || [];
    const cells = sp ? labels.map((l, i) => ({ l, n: names[i] || l, v: (sp.stats || [])[i] })).filter(c => c.v != null && c.v !== "") : [];
    const top = new Set(); for (const k of GRID_PICK) { const i = cells.findIndex(c => c.l === k); if (i >= 0 && top.size < 6) top.add(i); }
    const shown = v.allStats ? cells : cells.filter((c, i) => top.has(i));
    const grid = shown.map(c => `<div title="${esc(c.n)}"><b>${esc(c.v)}</b><span>${esc(v.allStats ? c.n : c.l)}</span></div>`).join("");
    // Latest note and recent games.
    const note = ov.rotowire && (ov.rotowire.headline || ov.rotowire.description) ? { text: ov.rotowire.headline || ov.rotowire.description, at: ov.rotowire.published }
      : (ov.news || [])[0] ? { text: ov.news[0].headline, at: ov.news[0].published } : null;
    const gl = ov.gameLog || {}, glStats = (gl.statistics || [])[0] || {}, glLabels = glStats.labels || [];
    const cols = LOG_PICK.filter(l => glLabels.includes(l)).slice(0, 3);
    const games = (glStats.events || []).slice(0, 5).map(ev => {
      const info = (gl.events || {})[ev.eventId] || {};
      const when = info.gameDate ? new Date(info.gameDate).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
      const res = info.gameResult ? `<span class="${info.gameResult === "W" ? "w" : info.gameResult === "L" ? "l" : ""}">${esc(info.gameResult)} ${esc(info.score || "")}</span>` : esc(info.score || "");
      return `<tr class="tap-game" data-game="${esc(v.league)}:${esc(ev.eventId)}"><td class="tm">${esc(when)} ${esc(info.atVs || "")} ${esc((info.opponent || {}).abbreviation || "")}</td><td>${res}</td>${cols.map(c => `<td>${esc((ev.stats || [])[glLabels.indexOf(c)] ?? "")}</td>`).join("")}</tr>`;
    }).join("");
    box.innerHTML = `
      <section class="card pp-bio">
        <div class="pp-av" style="background:${esc(color)}">${esc(a.jersey || (a.displayName || "?").split(" ").map(w => w[0]).join("").slice(0, 2))}</div>
        <div class="pp-who"><h1>${esc(a.displayName || v.name)}</h1>
          ${LEAGUE[v.league] && !isPeople(v.league) ? followBtn(v.league, v.id, a.displayName || v.name, team.id, team.displayName, true) : ""}
          <div class="small muted">${[((a.position || {}).abbreviation), a.jersey ? `#${a.jersey}` : ""].filter(Boolean).map(esc).join(" · ")}${team.id ? ` · <button type="button" class="pl-link" data-team="${esc(v.league)}:${esc(String(team.id))}">${esc(team.displayName || team.name || "")}</button>` : ""}</div>
          ${facts.length ? `<div class="small muted">${facts.map(esc).join(" · ")}</div>` : ""}
          ${status ? `<span class="pp-status ${bad ? "bad" : "ok"}">● ${esc(status)}${injDetail ? ` · ${esc(injDetail)}` : ""}</span>` : ""}
          ${inj && (inj.shortComment || inj.longComment) ? `<div class="small pp-injnote">${esc(inj.shortComment || inj.longComment)}</div>` : ""}
        </div>
      </section>
      ${cells.length ? `<section class="card"><div class="card-head">Stats<span>${esc(splitName((sp && sp.displayName) || ""))}</span></div>
        ${splits.length > 1 ? `<div class="seg pp-seg" role="group" aria-label="Which stats">${splits.map((s, i) => `<button type="button" data-split="${i}" aria-pressed="${i === si}">${esc(splitName(s.displayName || ""))}</button>`).join("")}</div>` : ""}
        <div class="pp-grid">${grid}</div>
        ${cells.length > shown.length || v.allStats ? `<button type="button" class="btn link small pp-more" id="ppAll">${v.allStats ? "Fewer stats" : `All ${cells.length} stats`}</button>` : ""}
      </section>` : `<section class="card"><div class="row muted">No stats yet this season.</div></section>`}
      ${note ? `<section class="card"><div class="card-head">Latest${note.at ? `<span>${esc(new Date(note.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }))}</span>` : ""}</div><div class="pp-note">${esc(note.text)}<div class="small muted">via ESPN</div></div></section>` : ""}
      ${games ? `<section class="card"><div class="card-head">Last ${Math.min(5, (glStats.events || []).length)} games<span>Tap a game for its stats</span></div>
        <table class="stand pp-log"><thead><tr><th class="tm">Game</th><th></th>${cols.map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${games}</tbody></table></section>` : ""}`;
    box.querySelectorAll("[data-split]").forEach(b => b.onclick = () => { v.split = +b.dataset.split; paintPlayerPage(); });
    const all = document.getElementById("ppAll"); if (all) all.onclick = () => { v.allStats = !v.allStats; paintPlayerPage(); };
  }

  // ==================================================== 06-pickem.js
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

  // ==================================================== 07-games.js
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

  // ==================================================== 08-chat.js
  // ------------------------------------------------------------------- chat
  // Private groups with a General chat and a thread per game. Messages arrive live
  // (Supabase Realtime), with a quiet refresh every few seconds as a backup.
  const chatReady = () => state.chat.ok !== false && !!state.user;
  // Yellow count on the 🏆 button: picks still to make in this group this week.
  const pkBadge = g => { const n = ((state.pkSum || {})[g.id] || {}).toPick || 0; return n ? `<span class="pk-badge">${n > 99 ? "99+" : n}</span>` : ""; };
  const nameOf = (uid) => (state.chat.members.find(m => m.user_id === uid) || {}).display_name || "Former member";
  const me = () => state.user && state.user.id;

  function chatTime(iso) {
    const d = new Date(iso), now = new Date();
    const opts = sameLocalDay(d, now) ? { hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" };
    return new Intl.DateTimeFormat("en-US", opts).format(d);
  }
  const sameLocalDay = (a, b) => a.toDateString() === b.toDateString();

  // Highlight @mentions of people in the group.
  function chatText(body) {
    let html = esc(body);
    const names = state.chat.members.map(m => m.display_name).filter(Boolean).sort((a, b) => b.length - a.length);
    for (const n of names) {
      const re = new RegExp("@" + n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w])", "gi");
      html = html.replace(re, m => `<span class="mention">${m}</span>`);
    }
    return html;
  }

  function threadLabel(key, title) {
    if (key === "general") return "General";
    return title || key;
  }

  async function loadGroups() {
    const { data, error } = await sb.from("group_members")
      .select("group_id, role, chat_notify, pk_remind, last_read_at, display_name, groups(id, name, invite_code, created_by, pickem)")
      .eq("user_id", me());
    if (error) {
      // Chat tables not created yet (chat-setup.sql not run): hide chat quietly.
      if (/does not exist|schema cache|PGRST20/i.test(error.message + (error.code || ""))) {
        state.chat.ok = false;
        const t = document.querySelector('.tabs button[data-tab="chat"]');
        if (t) t.remove();
        if (state.tab === "chat") { state.tab = "today"; renderApp(); }
      }
      state.chat.groups = [];
      return;
    }
    state.chat.ok = true;
    const groups = (data || []).filter(r => r.groups).map(r => ({ ...r.groups, my: r }));
    if (groups.length) {
      const { data: recent } = await sb.from("messages").select("group_id, user_id, body, deleted, thread_title, created_at, app")
        .in("group_id", groups.map(g => g.id)).order("created_at", { ascending: false }).limit(200);
      for (const g of groups) {
        const mine = (recent || []).filter(m => m.group_id === g.id);
        g.last = mine[0] || null;
        g.unread = mine.some(m => m.user_id !== me() && new Date(m.created_at) > new Date(g.my.last_read_at));
      }
      groups.sort((a, b) => new Date(b.last ? b.last.created_at : 0) - new Date(a.last ? a.last.created_at : 0));
    }
    state.chat.groups = groups;
    paintChatBadge();
  }

  function paintChatBadge() {
    const btn = document.querySelector('.tabs button[data-tab="chat"]');
    if (btn) btn.classList.toggle("unread", (state.chat.groups || []).some(g => g.unread));
  }

  function stopLive() {
    clearInterval(state.chat.poll); state.chat.poll = null;
    if (state.chat.channel) { try { sb.removeChannel(state.chat.channel); } catch (e) {} state.chat.channel = null; }
  }
  function startLive(groupId, onChange) {
    stopLive();
    try {
      state.chat.channel = sb.channel("group-" + groupId)
        .on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: `group_id=eq.${groupId}` }, () => onChange())
        .subscribe();
    } catch (e) { /* Realtime not available: polling below still works */ }
    state.chat.poll = setInterval(() => { if (document.visibilityState === "visible") onChange(); }, 8000);
  }

  // ---- Chat tab: list of groups
  async function renderChat() {
    closeGroupInfo();
    const view = document.getElementById("view");
    if (state.chat.groupId) return renderGroup();
    stopLive();
    view.innerHTML = `<header class="top brand-head"><div><div class="kicker">Your groups</div><h1>Chat</h1></div>
      <button type="button" class="icon-btn" data-newgroup aria-label="New group"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button></header>
      <div id="chatBody"><div class="empty">Loading…</div></div>`;
    await loadGroups();
    if (state.tab !== "chat" || state.chat.groupId) return;
    const body = document.getElementById("chatBody");
    if (!body) return;
    if (state.chat.ok === false) {
      body.innerHTML = `<div class="empty">Group chat isn't set up yet.<br><span class="small">Whoever runs Sports Digest needs to run <code>chat-setup.sql</code> in Supabase.</span></div>`;
      return;
    }
    const groups = state.chat.groups;
    body.innerHTML = `
      ${groups.length ? `<section class="card">${groups.map(g => `
        <button type="button" class="grouprow" data-group="${esc(g.id)}">
          <div class="gr-main"><div class="gr-name">${g.unread ? '<span class="dot" aria-label="New messages"></span>' : ""}${esc(g.name)}</div>
            <div class="gr-last">${g.last ? (g.last.deleted ? "<em>Message deleted</em>" : esc(g.last.app && g.last.app.body ? "🏆 " + g.last.app.body : (g.last.thread_title ? g.last.thread_title + ": " : "") + g.last.body)) : "No messages yet"}</div></div>
          <div class="gr-time">${g.last ? esc(chatTime(g.last.created_at)) : ""}</div>
        </button>`).join("")}</section>`
        : `<div class="empty-start"><div class="es-icon" aria-hidden="true">💬</div><div class="es-title">No groups yet</div>
            <div>Chat and run a Pick'em with friends.</div>
            <button type="button" class="btn primary" data-newgroup>＋ New group</button></div>`}
      <p class="invite-tip">Got an invite link? Just open it on this phone.</p>`;
    body.querySelectorAll("[data-group]").forEach(b => b.onclick = () => openGroup(b.dataset.group));
    view.querySelectorAll("[data-newgroup]").forEach(b => b.onclick = openNewGroupSheet);
  }

  // "New group": a sheet that slides up from the bottom (opened by the + in the Chat header).
  function closeNewGroupSheet() {
    const el = document.getElementById("newGroupSheet");
    if (el) el.remove();
    document.removeEventListener("keydown", sheetKeys);
  }
  function sheetKeys(e) { if (e.key === "Escape") closeNewGroupSheet(); }
  function openNewGroupSheet() {
    closeNewGroupSheet();
    document.body.insertAdjacentHTML("beforeend", `<div id="newGroupSheet">
      <div class="ng-bg" data-close></div>
      <form class="ng-sheet" role="dialog" aria-modal="true" aria-labelledby="ngTitle" novalidate>
        <div class="ng-grab" aria-hidden="true"></div>
        <h2 id="ngTitle">New group</h2>
        <p class="muted">Name it, then share the invite link with friends.</p>
        <input id="groupName" type="text" maxlength="40" placeholder="e.g. Brock's crew" autocomplete="off" enterkeyhint="done">
        <p class="error hidden" id="groupErr"></p>
        <div class="ng-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" id="groupCreate">Create</button></div>
      </form></div>`);
    const root = document.getElementById("newGroupSheet");
    root.querySelectorAll("[data-close]").forEach(b => b.onclick = closeNewGroupSheet);
    document.addEventListener("keydown", sheetKeys);
    const input = document.getElementById("groupName");
    setTimeout(() => input.focus(), 50);
    input.oninput = () => document.getElementById("groupErr").classList.add("hidden");
    root.querySelector("form").onsubmit = async ev => {
      ev.preventDefault();
      const name = input.value.trim();
      const err = document.getElementById("groupErr");
      if (!name) { err.textContent = "Give your group a name."; err.classList.remove("hidden"); return; }
      const btn = document.getElementById("groupCreate");
      btn.disabled = true;
      const { data, error } = await sb.from("groups").insert({ name, created_by: me() }).select().single();
      if (error) { btn.disabled = false; err.textContent = error.message; err.classList.remove("hidden"); return; }
      closeNewGroupSheet();
      await loadGroups();
      state.chat.showSettings = true;     // show the invite link right away
      openGroup(data.id);
    };
  }

  // from = { tab, y } when a chat view was opened from another tab (Discuss or Pick'em on the Games tab):
  // its Back button then returns to that tab, at the same spot on the screen.
  const fromLabel = f => f.tab === "chat" ? (f.thread === "general" ? "General" : "Chat") : ({ today: "Games", sched: "Schedule", news: "News", team: "Back", game: "Back" })[f.tab] || "Back";
  function backToFrom() {
    const f = state.chatFrom; state.chatFrom = null;
    if (f.tab === "chat" && f.groupId) { openGroup(f.groupId, f.thread || null, f.title || ""); restoreScroll(f.y); return; }
    state.chat.thread = null; state.chat.groupId = null;
    state.tab = f.tab; if (f.tab !== "team" && f.tab !== "game") store.set("tab", f.tab);
    renderApp(); restoreScroll(f.y);
  }
  function openGroup(id, thread = null, title = "", from = null) {
    state.chatFrom = from;
    if (thread) state.chat.showSettings = false;
    state.chat.groupId = id;
    state.chat.thread = thread;
    state.chat.threadTitle = title;
    if (state.tab !== "chat") { state.tab = "chat"; store.set("tab", "chat"); renderApp(); }
    else renderGroup();
    window.scrollTo(0, 0);
  }

  async function loadMembers(groupId) {
    const { data } = await sb.from("group_members").select("user_id, display_name, role, chat_notify").eq("group_id", groupId).order("joined_at");
    state.chat.members = data || [];
  }

  async function markRead(groupId) {
    await sb.from("group_members").update({ last_read_at: new Date().toISOString() }).eq("group_id", groupId).eq("user_id", me());
    const g = (state.chat.groups || []).find(x => x.id === groupId);
    if (g) { g.unread = false; g.my.last_read_at = new Date().toISOString(); }
    paintChatBadge();
  }

  // ---- One group: its threads (or one thread)
  async function renderGroup() {
    const id = state.chat.groupId;
    await loadGroups();                     // always re-check: you may have been removed
    if (state.chat.groupId !== id) return;  // moved on while loading
    const g = (state.chat.groups || []).find(x => x.id === id);
    if (!g) { state.chat.groupId = null; toast("You're not in that group anymore."); return renderChat(); }
    if (state.chat.thread === "pickem") return renderPickem(g);
    if (!state.chat.thread) state.chat.thread = "general";   // a group opens straight into its chat
    return renderThread(g);
  }

  // Game threads as chips under the header: General + threads with a message in the last 7 days.
  async function paintThreadChips(g) {
    const box = document.getElementById("threadChips");
    if (!box) return;
    const { data } = await sb.from("messages").select("thread, thread_title, user_id, created_at")
      .eq("group_id", g.id).order("created_at", { ascending: false }).limit(300);
    if (!document.getElementById("threadChips") || state.chat.groupId !== g.id) return;
    const cur = state.chat.thread, weekAgo = Date.now() - 7 * 864e5, unreadSince = new Date(g.my.last_read_at);
    const byThread = new Map([["general", null]]);
    for (const m of data || []) if (!byThread.has(m.thread) && (m.thread === cur || new Date(m.created_at) > weekAgo)) byThread.set(m.thread, m);
    if (cur !== "general" && !byThread.has(cur)) byThread.set(cur, { thread_title: state.chat.threadTitle });
    if (byThread.size < 2) { box.innerHTML = ""; box.classList.add("hidden"); return; }
    box.classList.remove("hidden");
    box.innerHTML = [...byThread.entries()].map(([t, m]) => {
      const unread = m && m.user_id && m.user_id !== me() && t !== cur && new Date(m.created_at) > unreadSince;
      return `<button type="button" data-thread="${esc(t)}" data-title="${esc(m ? m.thread_title || "" : "")}" aria-pressed="${t === cur}">${t === "general" ? "💬 General" : "🏟 " + esc(threadLabel(t, m && m.thread_title))}${unread ? '<span class="dot" aria-label="New messages"></span>' : ""}</button>`;
    }).join("");
    box.querySelectorAll("[data-thread]").forEach(b => b.onclick = () => {
      if (b.dataset.thread === state.chat.thread) return;
      const from = state.chatFrom;
      openGroup(g.id, b.dataset.thread, b.dataset.title, from);
    });
  }

  // Group info (invite link, alerts, people, leave): a sheet from the ⋯ button.
  function closeGroupInfo() {
    const el = document.getElementById("groupInfo");
    if (el) el.remove();
    state.chat.showSettings = false;
    document.removeEventListener("keydown", infoKeys);
  }
  function infoKeys(e) { if (e.key === "Escape") closeGroupInfo(); }
  async function openGroupInfo(g) {
    closeGroupInfo();
    if (!state.chat.members.length) await loadMembers(g.id);
    document.body.insertAdjacentHTML("beforeend", `<div id="groupInfo">
      <div class="ng-bg" data-close></div>
      <div class="info-sheet" role="dialog" aria-modal="true" aria-label="Group info">
        <div class="info-top"><h2>${esc(g.name)}</h2><button type="button" class="btn link" data-close>Done</button></div>
        <div id="gsettings"></div></div></div>`);
    document.querySelectorAll("#groupInfo [data-close]").forEach(b => b.onclick = closeGroupInfo);
    document.addEventListener("keydown", infoKeys);
    state.chat.showSettings = true;
    paintSettings(g);
  }

  function paintSettings(g) {
    const box = document.getElementById("gsettings");
    if (!box) return;
    if (!state.chat.showSettings) { box.innerHTML = ""; return; }
    const owner = g.my.role === "owner";
    const link = location.origin + location.pathname + "#join=" + g.invite_code;
    const notifyNote = PUSH_ON ? "" : `<p class="hint" style="margin:0 0 8px">Phone alerts start working once notifications are set up for Sports Digest.</p>`;
    box.innerHTML = `<section class="card" style="padding:14px">
      <div class="label">Invite friends</div>
      <div class="invite"><input type="text" readonly value="${esc(link)}" id="inviteLink" aria-label="Invite link">
        <button class="btn" id="shareLink" style="height:46px">${navigator.share ? "Share" : "Copy"}</button></div>
      <div class="small muted" style="margin:4px 0 12px">Anyone with this link can join (up to 50 people).
        ${owner ? `<button class="btn link small" id="newLink" style="padding:0">Make a new link</button>` : ""}</div>
      <div class="switch-row" style="padding:10px 0"><div class="txt"><div>Phone alerts for this group</div></div>
        <select id="chatNotify" aria-label="Phone alerts for this group">
          ${[["all", "Every message"], ["mentions", "When I'm @mentioned"], ["off", "Off"]].map(([k, l]) => `<option value="${k}" ${g.my.chat_notify === k ? "selected" : ""}>${l}</option>`).join("")}
        </select></div>${notifyNote}
      ${pkContests(g.pickem).length ? `<div class="switch-row" style="padding:10px 0"><div class="txt"><div>Pick'em reminders</div><div class="small muted">30 minutes before the day's first game, if you still have picks to make</div></div>
        <select id="pkRemind" aria-label="Pick'em reminders">
          <option value="on" ${g.my.pk_remind !== false ? "selected" : ""}>On</option><option value="off" ${g.my.pk_remind === false ? "selected" : ""}>Off</option>
        </select></div>` : ""}
      <div class="switch-row" style="padding:10px 0"><div class="txt"><div>My name here</div></div>
        <input type="text" id="myName" maxlength="40" value="${esc(g.my.display_name)}" style="width:150px;height:38px" aria-label="My name in this group"></div>
      <div class="label" style="margin-top:12px">People (${state.chat.members.length})</div>
      <div class="members">${state.chat.members.map(m => `<div class="member"><span>${esc(m.display_name)}${m.role === "owner" ? ' <span class="small muted">· owner</span>' : ""}${m.user_id === me() ? ' <span class="small muted">· you</span>' : ""}</span>
        ${owner && m.user_id !== me() ? `<button class="btn link small" data-remove="${esc(m.user_id)}" style="padding:0">Remove</button>` : ""}</div>`).join("")}</div>
      <div style="margin-top:12px">${owner
        ? `<button class="btn danger" id="deleteGroup">Delete group</button>`
        : `<button class="btn danger" id="leaveGroup">Leave group</button>`}</div>
    </section>`;
    const share = document.getElementById("shareLink");
    share.onclick = async () => {
      if (navigator.share) { try { await navigator.share({ title: `Join ${g.name} on Sports Digest`, url: link }); return; } catch (e) { return; } }
      try { await navigator.clipboard.writeText(link); toast("Invite link copied."); }
      catch (e) { document.getElementById("inviteLink").select(); toast("Select the link and copy it."); }
    };
    const nl = document.getElementById("newLink");
    if (nl) nl.onclick = async () => {
      if (!confirm("Make a new invite link? The old one will stop working.")) return;
      const { data, error } = await sb.rpc("new_invite_code", { g: g.id });
      if (error) return toast(error.message);
      g.invite_code = data; paintSettings(g); toast("New invite link ready.");
    };
    document.getElementById("chatNotify").onchange = async e => {
      const v = e.target.value;
      const { error } = await sb.from("group_members").update({ chat_notify: v }).eq("group_id", g.id).eq("user_id", me());
      if (error) return toast(error.message);
      g.my.chat_notify = v;
      toast(v === "off" ? "No phone alerts from this group." : v === "all" ? "You'll get every message." : "You'll get alerts when someone @mentions you.");
    };
    const pr = document.getElementById("pkRemind");
    if (pr) pr.onchange = async e => {
      const on = e.target.value === "on";
      const { error } = await sb.from("group_members").update({ pk_remind: on }).eq("group_id", g.id).eq("user_id", me());
      if (error) return toast(error.message);
      g.my.pk_remind = on;
      toast(on ? "You'll get a reminder when you have picks to make." : "No Pick'em reminders from this group.");
    };
    document.getElementById("myName").onchange = async e => {
      const v = e.target.value.trim().slice(0, 40);
      if (!v) { e.target.value = g.my.display_name; return; }
      const { error } = await sb.from("group_members").update({ display_name: v }).eq("group_id", g.id).eq("user_id", me());
      if (error) return toast(error.message);
      g.my.display_name = v; await loadMembers(g.id); paintSettings(g); toast("Name updated.");
    };
    box.querySelectorAll("[data-remove]").forEach(b => b.onclick = async () => {
      const who = nameOf(b.dataset.remove);
      if (!confirm(`Remove ${who} from ${g.name}?`)) return;
      const { error } = await sb.from("group_members").delete().eq("group_id", g.id).eq("user_id", b.dataset.remove);
      if (error) return toast(error.message);
      await loadMembers(g.id); paintSettings(g); toast(`${who} was removed.`);
    });
    const del = document.getElementById("deleteGroup");
    if (del) del.onclick = async () => {
      if (!confirm(`Delete ${g.name} and all its messages for everyone?`)) return;
      const { error } = await sb.from("groups").delete().eq("id", g.id);
      if (error) return toast(error.message);
      stopLive(); state.chat.groupId = null; state.chat.showSettings = false; toast("Group deleted."); renderChat();
    };
    const leave = document.getElementById("leaveGroup");
    if (leave) leave.onclick = async () => {
      if (!confirm(`Leave ${g.name}?`)) return;
      const { error } = await sb.from("group_members").delete().eq("group_id", g.id).eq("user_id", me());
      if (error) return toast(error.message);
      stopLive(); state.chat.groupId = null; state.chat.showSettings = false; toast(`You left ${g.name}.`); renderChat();
    };
  }

  // ---- One thread: the conversation
  async function renderThread(g) {
    const view = document.getElementById("view");
    const id = g.id, thread = state.chat.thread;
    const game = findGame(thread);
    view.innerHTML = `<div class="chat-head">
      <header class="top static brand-head"><div><button class="btn link back" id="back">‹ ${state.chatFrom ? fromLabel(state.chatFrom) : "Chat"}</button>
        <h1 style="font-size:22px">${esc(g.name)}</h1></div>
        <div class="head-actions">
          <button type="button" class="icon-btn pk-head" id="openPickem" aria-label="Pick'em">🏆${pkBadge(g)}</button>
          <button type="button" class="icon-btn" id="gset" aria-label="Group info">⋯</button></div></header>
      <div class="thread-chips hidden" id="threadChips"></div>
      ${game ? `<div class="card scoreline" id="scoreline">${scoreLine(game)}</div>` : ""}</div>
      <div id="msgs" class="msgs" aria-live="polite"><div class="empty">Loading…</div></div>
      <form id="composer" class="composer" novalidate>
        <div id="mentionPick" class="mentionpick hidden"></div>
        <div class="composer-row">
          <textarea id="msg" rows="1" maxlength="1000" placeholder="Message ${esc(g.name)}" aria-label="Message"></textarea>
          <button class="btn primary" id="sendMsg" aria-label="Send">Send</button>
        </div>
      </form>`;
    document.getElementById("back").onclick = () => {
      if (state.chatFrom) return backToFrom();
      state.chat.thread = null; state.chat.groupId = null; renderChat();
    };
    document.getElementById("openPickem").onclick = () => openGroup(id, "pickem", "", state.chatFrom);
    document.getElementById("gset").onclick = () => openGroupInfo(g);
    let lastIds = "";
    const paint = async (scroll) => {
      const { data, error } = await sb.from("messages").select("id, user_id, body, deleted, created_at, app")
        .eq("group_id", id).eq("thread", thread).order("created_at", { ascending: false }).limit(200);
      const box = document.getElementById("msgs");
      if (!box || state.chat.thread !== thread || state.chat.groupId !== id) return;
      if (error) { box.innerHTML = `<div class="empty">${esc(error.message)}</div>`; return; }
      const list = (data || []).reverse();
      const sig = list.map(m => m.id + (m.deleted ? "d" : "")).join(",");
      if (sig === lastIds) return;           // nothing new: don't redraw (keeps your scroll spot)
      const nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 120;
      lastIds = sig;
      const owner = g.my.role === "owner";
      const ACT = { picks: "Make picks ›", results: "See picks ›", board: "Leaderboard ›" };
      box.innerHTML = list.length ? list.map(m => {
        if (m.app && !m.deleted) {   // written by the app (Pick'em): a blue card, not a friend's bubble
          const a = m.app;
          return `<div class="msg app"><div class="app-post">
            <div class="by">${esc(a.title || "🏆 Pick'em")}</div><div>${esc(a.body || m.body)}</div>
            ${(() => {   // long lists show 5 lines + "+N more", which opens the rest right here
              const ls = (a.lines || []).filter(l => !/^\+\d+ more$/.test(l)), old = (a.lines || []).find(l => /^\+\d+ more$/.test(l));
              if (!ls.length) return "";
              const open = (state.chat.openPosts || new Set()).has(m.id), extra = ls.length - 5;
              return `<div class="app-lines">${(open ? ls : ls.slice(0, 5)).map(l => `<div>${esc(l)}</div>`).join("")}
                ${extra > 0 ? `<button type="button" class="btn link small app-more" data-more="${m.id}">${open ? "Show less" : `+${extra} more`}</button>` : old ? `<div class="muted">${esc(old)}</div>` : ""}</div>`;
            })()}
            ${ACT[a.action] ? `<button type="button" class="btn link small app-act" data-app-act="${esc(a.action)}" data-contest="${esc(a.contest || "")}">${ACT[a.action]}</button>` : ""}
          </div><div class="when">${esc(chatTime(m.created_at))}</div></div>`;
        }
        const mine = m.user_id === me();
        const canDelete = !m.deleted && (mine || owner);
        return `<div class="msg ${mine ? "mine" : ""}">
          ${mine ? "" : `<div class="who">${esc(nameOf(m.user_id))}</div>`}
          <div class="bubble ${m.deleted ? "deleted" : ""}" ${canDelete ? `data-del="${m.id}" role="button" tabindex="0" title="Tap to delete"` : ""}>${m.deleted ? "Message deleted" : chatText(m.body)}</div>
          <div class="when">${esc(chatTime(m.created_at))}</div></div>`;
      }).join("") : `<div class="empty">No messages yet. Start the conversation!</div>`;
      box.querySelectorAll("[data-more]").forEach(b => b.onclick = e => {
        e.stopPropagation();
        const s = state.chat.openPosts || (state.chat.openPosts = new Set()), k = +b.dataset.more;
        s.has(k) ? s.delete(k) : s.add(k);
        const y = window.scrollY; lastIds = ""; Promise.resolve(paint(false)).then(() => window.scrollTo(0, y));
      });
      box.querySelectorAll("[data-app-act]").forEach(b => b.onclick = e => {
        e.stopPropagation();
        const v = b.dataset.appAct;
        state.pk = { groupId: id, view: v === "board" ? "board" : v === "results" ? "results" : "picks", setup: false, contest: b.dataset.contest || undefined };
        // Back from there returns to this chat, where you were.
        openGroup(id, "pickem", "", { tab: "chat", groupId: id, thread: state.chat.thread, title: state.chat.threadTitle, y: window.scrollY });
      });
      box.querySelectorAll(".bubble[data-del]").forEach(b => b.onclick = async () => {
        if (!confirm("Delete this message?")) return;
        const { error } = await sb.from("messages").update({ deleted: true }).eq("id", +b.dataset.del);
        if (error) return toast(error.message);
        paint(false);
      });
      if (scroll || nearBottom) window.scrollTo(0, document.body.scrollHeight);
      markRead(id);
    };

    const input = document.getElementById("msg");
    const picker = document.getElementById("mentionPick");
    input.oninput = () => {
      input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 140) + "px";
      const m = input.value.slice(0, input.selectionStart).match(/@([\w .'-]{0,20})$/);
      const options = m ? state.chat.members.filter(x => x.user_id !== me() && x.display_name.toLowerCase().startsWith(m[1].toLowerCase())) : [];
      picker.classList.toggle("hidden", !options.length);
      picker.innerHTML = options.map(x => `<button type="button" data-mention="${esc(x.display_name)}">@${esc(x.display_name)}</button>`).join("");
      picker.querySelectorAll("[data-mention]").forEach(b => b.onclick = () => {
        const before = input.value.slice(0, input.selectionStart).replace(/@[\w .'-]{0,20}$/, "@" + b.dataset.mention + " ");
        input.value = before + input.value.slice(input.selectionStart);
        picker.classList.add("hidden"); input.focus();
      });
    };
    input.onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && !/iphone|ipad|android/i.test(navigator.userAgent)) { e.preventDefault(); document.getElementById("composer").requestSubmit(); } };
    document.getElementById("composer").onsubmit = async ev => {
      ev.preventDefault();
      const body = input.value.trim();
      if (!body) return;
      const btn = document.getElementById("sendMsg");
      btn.disabled = true;
      const { error } = await sb.from("messages").insert({ group_id: id, thread, thread_title: thread === "general" ? "" : (state.chat.threadTitle || "").slice(0, 80), body: body.slice(0, 1000) });
      btn.disabled = false;
      if (error) return toast(/Slow down/.test(error.message) ? "Slow down! Too many messages in a minute." : "Couldn't send: " + error.message);
      input.value = ""; input.style.height = "auto"; picker.classList.add("hidden");
      await paint(true);
    };
    // Typing works right away; members and messages load next.
    await loadMembers(id);
    if (state.chat.showSettings) openGroupInfo(g);   // a new group: show the invite link right away
    await paint(true);
    paintThreadChips(g);
    startLive(id, async () => { await paint(false); paintThreadChips(g); const sl = document.getElementById("scoreline"); const gm = findGame(thread); if (sl && gm) sl.innerHTML = scoreLine(gm); });
  }

  function findGame(key) {
    if (!key || key === "general") return null;
    for (const d of Object.values(state.days)) for (const r of d.leagues) for (const g of r.games) if (g.key === key) return g;
    return null;
  }
  function scoreLine(g) {
    if (isEvent(g)) return `<strong>${esc(g.card)}</strong> · ${g.state === "in" ? '<span class="live">● Live</span>' : g.state === "post" ? "Final" : esc(timeIn(g.start, state.sub.timezone))}`;
    const st = g.state === "in" ? `<span class="live">● ${esc(g.detail)}</span>` : g.state === "post" ? esc(g.detail || "Final") : esc(g.tbd ? "Time TBD" : timeIn(g.start, state.sub.timezone));
    const sc = g.state === "pre" ? "" : ` ${esc(g.away.score)}–${esc(g.home.score)}`;
    return `<strong>${esc(g.away.name)} @ ${esc(g.home.name)}</strong>${sc} · ${st}`;
  }
  function gameTitle(g) {
    const day = new Intl.DateTimeFormat("en-US", { timeZone: state.sub.timezone, weekday: "short", month: "short", day: "numeric" }).format(g.start || new Date());
    return (isEvent(g) ? g.card : `${g.away.name} @ ${g.home.name}`).slice(0, 60) + " · " + day;
  }

  // 💬 Discuss on a game: open (or start) that game's thread in one of your groups.
  async function discuss(key) {
    const g = findGame(key);
    if (!g) return;
    if (!state.chat.groups) await loadGroups();
    const groups = state.chat.groups || [];
    const from = { tab: state.tab, y: window.scrollY };
    if (groups.length === 1) return openGroup(groups[0].id, key, gameTitle(g), from);
    const pick = document.createElement("div");
    pick.className = "sheet";
    pick.innerHTML = `<div class="sheet-card" role="dialog" aria-label="Choose a group"><div class="label">Discuss ${esc(isEvent(g) ? g.card : g.away.name + " @ " + g.home.name)} in…</div>
      ${groups.map(x => `<button type="button" class="btn block" data-g="${esc(x.id)}" style="margin-top:8px">${esc(x.name)}</button>`).join("")}
      <button type="button" class="btn link block" id="cancelPick">Cancel</button></div>`;
    document.body.appendChild(pick);
    pick.onclick = e => { if (e.target === pick || e.target.id === "cancelPick") pick.remove(); };
    pick.querySelectorAll("[data-g]").forEach(b => b.onclick = () => { pick.remove(); openGroup(b.dataset.g, key, gameTitle(g), from); });
  }

  // Invite links: .../#join=CODE
  async function handleJoin(code) {
    store.set("pendingJoin", null);
    const name = (state.sub && state.sub.name) || "";
    const view = document.getElementById("view");
    state.tab = "chat";
    $app.querySelectorAll(".tabs button").forEach(b => b.dataset.tab === "chat" ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
    view.innerHTML = `<header class="top brand-head"><div><div class="kicker">Group invite</div><h1>Join the group?</h1></div></header>
      <form id="joinForm" class="card" style="padding:14px" novalidate>
        <label for="joinName" class="label">Your name in the group</label>
        <input id="joinName" type="text" maxlength="40" value="${esc(name)}" placeholder="First name">
        <p class="error hidden" id="joinErr"></p>
        <button class="btn primary block" style="margin-top:12px">Join group</button>
        <button type="button" class="btn link block" id="noJoin">No thanks</button>
      </form>`;
    document.getElementById("noJoin").onclick = () => { renderApp(); };
    document.getElementById("joinForm").onsubmit = async ev => {
      ev.preventDefault();
      const nm = document.getElementById("joinName").value.trim();
      const err = document.getElementById("joinErr");
      if (!nm) { err.textContent = "Enter a name so friends know who you are."; err.classList.remove("hidden"); return; }
      const { data, error } = await sb.rpc("join_group", { code, name: nm });
      if (error) { err.textContent = error.message; err.classList.remove("hidden"); return; }
      await loadGroups();
      const g = state.chat.groups.find(x => x.id === data);
      toast(g ? `You joined ${g.name}!` : "You're in!");
      openGroup(data);
    };
  }

  // ==================================================== 09-start.js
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
})();
