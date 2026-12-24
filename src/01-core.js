// Setup, theme, shared helpers, ESPN parsing, tickets/calendar helpers.
// Part of app.js: edit here, then run `node build.mjs` (see README).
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
