// Sports Digest widget for the Scriptable app (iPhone / iPad).
// Shows your teams' games: live scores, today's start times, recent finals and what's next.
// During a game: a live scoreboard (situation, last play, chance to win). Works on the home screen and lock screen.
// It updates itself: every few hours it checks the app for a newer version of this script.
const WIDGET_VERSION = 5;

// ========================= YOUR SETTINGS =========================
// Your Sports Digest account. Paste the same two values as the app's config.js.
// Then tap this script in Scriptable and choose "Sign in": the widget uses the
// teams you pick in the app's My Teams screen. No list to keep up to date here.
const SUPABASE_URL = "https://aunsqenueltgbhbsuxxn.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF1bnNxZW51ZWx0Z2JoYnN1eHhuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM5MjMxNzYsImV4cCI6MjEwOTQ5OTE3Nn0.my0Lu1NNX6tNmq9YiWHnyHfmyJk4RecJFOPOU-z38mE";

// Teams to show when you're NOT signed in: "league:team".
// League is nfl, nba, nhl, mlb, cfb (college football), cbb (men's college basketball) or wnba.
// Team is the ESPN abbreviation (pro) or ESPN team number (college), e.g.
// espn.com/college-football/team/_/id/135/minnesota-golden-gophers  ->  135
const MY_TEAMS = [
  "nfl:min",   // Minnesota Vikings
  "nhl:min",   // Minnesota Wild
  "mlb:min",   // Minnesota Twins
  "cfb:135",   // Minnesota Golden Gophers football
  "cbb:135",   // Minnesota Golden Gophers basketball
];

// Where tapping the widget goes: your Sports Digest app address (SETUP.md step 9).
// Leave as "" to open ESPN instead.
const APP_URL = "https://brockstien.github.io/sports-digest-app/";

// Which teams the widget shows, in order of priority:
//   1. The widget's Parameter box (long-press > Edit Widget), e.g.  nfl:ari, nba:phx
//   2. Your Sports Digest account, if you've signed in
//   3. MY_TEAMS above
// =================================================================

const ESPN = "https://site.api.espn.com/apis/site/v2/sports";
const PATHS = {
  nfl: "football/nfl", nba: "basketball/nba", nhl: "hockey/nhl", mlb: "baseball/mlb", wnba: "basketball/wnba",
  cfb: "football/college-football", cbb: "basketball/mens-college-basketball",
};
const LEAGUE_NAMES = { nfl: "NFL", nba: "NBA", nhl: "NHL", mlb: "MLB", wnba: "WNBA", cfb: "CFB", cbb: "CBB" };

// Brand colors (navy, blue and yellow from the app logo).
const RED = new Color("#ff6b6b");
const ACCENT = new Color("#ffd24a");          // yellow: the SPORTS DIGEST label
const BG = new Color("#0f1f3d");              // navy
const INK = new Color("#ffffff");
const MUTED = new Color("#b9c8e6");
const LIVE = new Color("#ff6b6b");
const BLUE = new Color("#4f8df7");
const TRACK = new Color("#33476e");
const PANEL = new Color("#ffffff", 0.08);

const fm = FileManager.local();
const CACHE_DIR = fm.joinPath(fm.cacheDirectory(), "sports-digest-widget");
if (!fm.fileExists(CACHE_DIR)) fm.createDirectory(CACHE_DIR, true);
const DATA_CACHE = fm.joinPath(CACHE_DIR, "games.json");

// ------------------------------------------------------------ updates itself
// Every 3 hours: fetch the newest widget.js from the app and, if its WIDGET_VERSION is higher, replace this script.
// The new version runs from the next refresh on. Your sign-in is kept (it's stored separately).
const UPDATE_KEY = "sportsdigest.updateCheck";
async function selfUpdate() {
  try {
    if (!APP_URL || typeof module === "undefined" || !module.filename) return;
    const last = Keychain.contains(UPDATE_KEY) ? Number(Keychain.get(UPDATE_KEY)) : 0;
    if (Date.now() - last < 3 * 3600e3) return;   // check every 3 hours
    Keychain.set(UPDATE_KEY, String(Date.now()));
    const req = new Request(APP_URL.replace(/\/?$/, "/") + "widget.js?check=" + Date.now());
    req.timeoutInterval = 10;
    const code = await req.loadString();
    const v = Number((code.match(/const WIDGET_VERSION = (\d+);/) || [])[1] || 0);
    if (!(v > WIDGET_VERSION) || !/Sports Digest widget for the Scriptable app/.test(code) || code.length < 5000) return;
    const icloud = FileManager.iCloud();
    const mgr = module.filename.startsWith(icloud.documentsDirectory()) ? icloud : FileManager.local();
    mgr.writeString(module.filename, code);
  } catch (e) { /* try again tomorrow */ }
}

// ------------------------------------------------------------ which live game the small widget shows
// The game that started first; when it ends, the next one. Tapping the widget during two live games lets you switch.
const PIN_KEY = "sportsdigest.pinnedGame";
function readPin() { try { return Keychain.contains(PIN_KEY) ? JSON.parse(Keychain.get(PIN_KEY)) : null; } catch (e) { return null; } }
function setPin(id) { try { id ? Keychain.set(PIN_KEY, JSON.stringify({ id, at: Date.now() })) : (Keychain.contains(PIN_KEY) && Keychain.remove(PIN_KEY)); } catch (e) {} }
function liveGames(games) {
  const live = games.filter(g => g.state === "in").sort((a, b) => new Date(a.date) - new Date(b.date));
  const pin = readPin();
  if (pin) {
    const i = live.findIndex(g => g.id === pin.id);
    if (i > 0) live.unshift(live.splice(i, 1)[0]);
    else if (i < 0 && Date.now() - pin.at > 30 * 60e3) setPin(null);   // that game is over: back to the first-started rule
  }
  return live;
}

// ------------------------------------------------------------ settings
function parseTeams(text) {
  return text.split(/[,\n]/).map(s => s.trim().toLowerCase()).filter(Boolean).map(s => {
    const [league, team] = s.split(":").map(x => (x || "").trim());
    return PATHS[league] && team ? { league, team } : null;
  }).filter(Boolean);
}
const param = (typeof args !== "undefined" && args.widgetParameter) ? String(args.widgetParameter) : "";
let TEAMS = [];                 // filled in at the bottom (parameter, account or MY_TEAMS)
let ACCOUNT = { state: "off" }; // off | ok | cached | expired

// ------------------------------------------------------------ account (Supabase)
const ACCOUNT_ON = !!(SUPABASE_URL && SUPABASE_ANON_KEY);
const SESSION_KEY = "sports-digest-session";
const TEAMS_CACHE = fm.joinPath(CACHE_DIR, "account-teams.json");

async function supa(path, { method = "GET", body = null, token = null } = {}) {
  const req = new Request(SUPABASE_URL.replace(/\/$/, "") + path);
  req.method = method;
  req.timeoutInterval = 15;
  req.headers = { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json", Accept: "application/json",
                  ...(token || SUPABASE_ANON_KEY.split(".").length === 3 ? { Authorization: `Bearer ${token || SUPABASE_ANON_KEY}` } : {}) };
  if (body) req.body = JSON.stringify(body);
  let json = null;
  try { json = await req.loadJSON(); } catch (e) { if (!req.response || !req.response.statusCode) throw e; }
  const code = req.response ? req.response.statusCode : 0;
  if (code >= 400) {
    const err = new Error((json && (json.msg || json.message || json.error_description || json.error)) || `HTTP ${code}`);
    err.status = code;
    throw err;
  }
  return json;
}

function readSession() {
  try { return Keychain.contains(SESSION_KEY) ? JSON.parse(Keychain.get(SESSION_KEY)) : null; } catch (e) { return null; }
}
function saveSession(s) {
  Keychain.set(SESSION_KEY, JSON.stringify({
    access_token: s.access_token, refresh_token: s.refresh_token,
    expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600),
    user: { id: s.user.id, email: s.user.email },
  }));
}
function clearSession() { try { if (Keychain.contains(SESSION_KEY)) Keychain.remove(SESSION_KEY); } catch (e) {} }

// A signed-in session, refreshed when needed. null = not signed in, "expired" = must sign in again.
async function validSession() {
  const s = readSession();
  if (!s) return null;
  if (s.expires_at - 60 > Date.now() / 1000) return s;
  try {
    const fresh = await supa("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: s.refresh_token } });
    saveSession(fresh);
    return readSession();
  } catch (e) {
    return e.status ? "expired" : "offline";   // no status = no internet; keep the session for later
  }
}

// Turn the app's favorites ("Minnesota Vikings") into ESPN team numbers for each chosen league.
async function resolveTeams(row) {
  const favs = new Set((row.favorite_teams || []).map(f => String(f).toLowerCase()));
  const leagues = (row.leagues || []).filter(l => PATHS[l]);
  const key = "v3|" + JSON.stringify([...favs].sort()) + "|" + leagues.join(",");
  if (fm.fileExists(TEAMS_CACHE)) {
    try {
      const c = JSON.parse(fm.readString(TEAMS_CACHE));
      if (c.key === key && c.teams && c.teams.length && Date.now() - c.at < 30 * 24 * 36e5) return c.teams;
    } catch (e) { /* re-check below */ }
  }
  const teams = [];
  for (const lg of leagues) {
    // Team lists come from the app's Supabase "teams" function (the same list as My Teams); ESPN directly as a backup.
    let list = [];
    try {
      const d = await getJSON(`${SUPABASE_URL.replace(/\/$/, "")}/functions/v1/teams?league=${lg}`);
      list = (d.teams || []).map(t => ({ id: t.id, displayName: t.name, shortDisplayName: t.short, name: t.nick, location: t.location, abbreviation: t.abbr }));
    } catch (e) { /* fall back to ESPN */ }
    if (!list.length) {
      const data = await getJSON(`${ESPN}/${PATHS[lg]}/teams?limit=1000`);
      list = (((data.sports || [])[0] || {}).leagues || [{}])[0].teams || [];
    }
    for (const item of list) {
      const t = item.team || item;
      // Match any of ESPN's names: "Minnesota Vikings", "Vikings", "Minnesota", "MIN" (same as the email).
      const names = [t && t.displayName, t && t.shortDisplayName, t && t.name, t && t.nickname, t && t.location, t && t.abbreviation]
        .filter(Boolean).map(x => String(x).toLowerCase());
      if (t && t.id && names.some(n => favs.has(n)) && !teams.includes(`${lg}:${t.id}`)) teams.push(`${lg}:${t.id}`);
    }
  }
  if (teams.length) fm.writeString(TEAMS_CACHE, JSON.stringify({ key, at: Date.now(), teams }));
  return teams;
}

function cachedAccountTeams() {
  if (!fm.fileExists(TEAMS_CACHE)) return null;
  try { return JSON.parse(fm.readString(TEAMS_CACHE)).teams; } catch (e) { return null; }
}

// Teams from the account: {state, teams}. Falls back to the last known teams when offline.
async function accountTeams() {
  if (!ACCOUNT_ON) return { state: "off" };
  const s = await validSession();
  if (s === null) return { state: "off" };
  if (s === "expired") return { state: "expired", teams: cachedAccountTeams() };
  if (s === "offline") return { state: "cached", teams: cachedAccountTeams() };
  try {
    const rows = await supa(`/rest/v1/subscribers?select=favorite_teams,leagues&id=eq.${s.user.id}`, { token: s.access_token });
    if (!rows || !rows.length) return { state: "ok", teams: [], noSettings: true, email: s.user.email };
    const favCount = (rows[0].favorite_teams || []).length;
    const teams = await resolveTeams(rows[0]);
    return { state: "ok", teams, favCount, email: s.user.email };
  } catch (e) {
    if (e.status === 401) return { state: "expired", teams: cachedAccountTeams() };
    return { state: "cached", teams: cachedAccountTeams(), error: String(e.message || e) };
  }
}

async function ask(title, message, placeholder, keyboard, button) {
  const a = new Alert();
  a.title = title; a.message = message;
  const f = a.addTextField(placeholder, "");
  if (keyboard === "email") f.setEmailAddressKeyboard();
  if (keyboard === "number") f.setNumberPadKeyboard();
  a.addAction(button);
  a.addCancelAction("Cancel");
  const i = await a.presentAlert();
  return i === -1 ? null : a.textFieldValue(0).trim();
}
async function tell(title, message) {
  const a = new Alert(); a.title = title; a.message = message; a.addAction("OK"); await a.presentAlert();
}

// Sign in with the same email and password as the app. Make the account in the app first.
async function signIn() {
  if (!ACCOUNT_ON) {
    await tell("Almost there", "Paste your SUPABASE_URL and SUPABASE_ANON_KEY at the top of this script first (the same values as the app's config.js).");
    return false;
  }
  for (let tries = 0; tries < 3; tries++) {
    const a = new Alert();
    a.title = "Sign in to Sports Digest";
    a.message = tries ? "Wrong email or password. Try again." : "Use the same email and password as the app.";
    const ef = a.addTextField("name@example.com", ""); ef.setEmailAddressKeyboard();
    a.addSecureTextField("Password", "");
    a.addAction("Sign in");
    a.addCancelAction("Cancel");
    if (await a.presentAlert() === -1) return false;
    const email = a.textFieldValue(0).trim(), password = a.textFieldValue(1);
    if (!email || !password) continue;
    try {
      const s = await supa("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } });
      saveSession(s);
      if (fm.fileExists(TEAMS_CACHE)) fm.remove(TEAMS_CACHE);
      return true;
    } catch (e) {
      if (/not confirmed/i.test(e.message)) { await tell("Confirm your email first", "Open the link we emailed you when you made your account, then try again."); return false; }
      if (/rate|seconds|too many/i.test(e.message)) { await tell("Too many tries", "Wait a minute and try again."); return false; }
      if (e.status && e.status !== 400) { await tell("Couldn't sign in", e.message); return false; }
    }
  }
  await tell("Couldn't sign in", "No password yet, or forgot it? Open the app and tap \"Forgot password?\" to set one, then run this again.");
  return false;
}

async function menu() {
  let s = readSession();
  let expired = false;
  // A saved sign-in stops working if you sign out of the app on every device: start fresh.
  if (s && ACCOUNT_ON && (await validSession()) === "expired") { clearSession(); s = null; expired = true; }
  const a = new Alert();
  a.title = "Sports Digest widget";
  a.message = !ACCOUNT_ON ? "Showing the teams listed in this script."
    : expired ? "Your sign-in expired. Tap Sign in and use your app email and password."
    : s ? `Signed in as ${s.user.email}. Showing your teams from the app.` : "Sign in to use the teams you picked in the app.";
  a.addAction("Preview widget");
  if (ACCOUNT_ON && !s) a.addAction("Sign in");
  if (s) { a.addAction("Update my teams now"); a.addDestructiveAction("Sign out"); }
  a.addCancelAction("Close");
  const i = await a.presentSheet();
  const choice = i === -1 ? "Close" : ["Preview widget", ...(ACCOUNT_ON && !s ? ["Sign in"] : []), ...(s ? ["Update my teams now", "Sign out"] : [])][i];
  if (choice === "Sign in") { if (await signIn()) await tell("Signed in", "Your widget now shows the teams from your account."); }
  if (choice === "Update my teams now" && fm.fileExists(TEAMS_CACHE)) fm.remove(TEAMS_CACHE);
  if (choice === "Sign out") {
    clearSession();
    if (fm.fileExists(TEAMS_CACHE)) fm.remove(TEAMS_CACHE);
    await tell("Signed out", "The widget will show the teams listed in the script.");
  }
  return choice !== "Close";
}

// ------------------------------------------------------------ data
// ESPN turns away requests that don't look like a web browser, so identify as Safari.
const BROWSER_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
async function fetchJSON(url) {
  const req = new Request(url);
  req.timeoutInterval = 15;
  req.headers = { Accept: "application/json", "User-Agent": BROWSER_UA };
  let json = null;
  try { json = await req.loadJSON(); } catch (e) { if (!req.response || !req.response.statusCode) throw e; }
  const code = req.response ? req.response.statusCode : 0;
  if (code >= 400 || !json) throw new Error(`ESPN said ${code || "no response"}`);
  return json;
}
// ESPN blocks some phones and networks ("Access Denied", e.g. with iCloud Private Relay).
// Then ask the Sports Digest "espn" server function, which fetches the same address, and keep using it for 6 hours.
const ESPN_HOST = /^https:\/\/site(\.web)?\.api\.espn\.com\//;
const VIA_KEY = "sportsdigest.espnVia";
function viaServer() { try { return Keychain.contains(VIA_KEY) && Number(Keychain.get(VIA_KEY)) > Date.now(); } catch (e) { return false; } }
function rememberVia() { try { Keychain.set(VIA_KEY, String(Date.now() + 6 * 3600e3)); } catch (e) { /* fine */ } }
async function getJSON(url) {
  if (!ESPN_HOST.test(url) || !SUPABASE_URL) return fetchJSON(url);
  const backup = () => fetchJSON(`${SUPABASE_URL.replace(/\/$/, "")}/functions/v1/espn?url=${encodeURIComponent(url)}`);
  if (viaServer()) { try { return await backup(); } catch (e) { return fetchJSON(url); } }
  try { return await fetchJSON(url); }
  catch (e) {
    try { const d = await backup(); rememberVia(); return d; }
    catch (e2) { throw e; }
  }
}

function scoreOf(c) {
  const s = c.score;
  if (s === undefined || s === null) return "";
  return typeof s === "object" ? String(s.displayValue ?? s.value ?? "") : String(s);
}

function logoOf(team) {
  if (!team) return "";
  if (team.logo) return team.logo;
  return team.logos && team.logos[0] ? team.logos[0].href : "";
}

// One request per favorite: ESPN's team page includes its current or next game.
async function loadTeamGame(fav) {
  const data = await getJSON(`${ESPN}/${PATHS[fav.league]}/teams/${encodeURIComponent(fav.team)}`);
  const t = data.team;
  if (!t) return { fav, error: "not found" };
  const ev = (t.nextEvent || [])[0];
  if (!ev) return { fav, team: t.displayName, none: true, teamObj: t, myId: String(t.id) };
  return eventToGame(ev, fav, t);
}
// One ESPN event (from the team page or a scoreboard) as a widget game.
function eventToGame(ev, fav, t) {
  const comp = (ev.competitions || [])[0] || {};
  const cs = comp.competitors || [];
  const side = c => ({
    abbr: (c.team && c.team.abbreviation) || "?",
    name: (c.team && (c.team.shortDisplayName || c.team.displayName)) || "?",
    id: c.team && String(c.team.id),
    logo: logoOf(c.team),
    score: scoreOf(c),
    winner: !!c.winner,
    rank: c.curatedRank && c.curatedRank.current <= 25 ? c.curatedRank.current : null,
  });
  const home = side(cs.find(c => c.homeAway === "home") || cs[0] || {});
  const away = side(cs.find(c => c.homeAway === "away") || cs[1] || {});
  const status = (comp.status || ev.status || {}).type || {};
  const tv = [];
  for (const b of comp.broadcasts || []) {
    if (b.media && b.media.shortName) tv.push(b.media.shortName);
    for (const n of b.names || []) tv.push(n);
  }
  const link = ((ev.links || []).find(l => (l.rel || []).includes("summary")) || (ev.links || [])[0] || {}).href || "";
  return {
    fav, teamObj: t, league: fav.league, myId: String(t.id), myAbbr: t.abbreviation,
    record: t.record && t.record.items && t.record.items[0] ? t.record.items[0].summary : "",
    id: String(ev.id || ""), date: ev.date, tbd: comp.timeValid === false || ev.timeValid === false,
    state: status.state || "pre", detail: status.shortDetail || status.detail || "",
    home, away, tv: [...new Set(tv)].join(", "), link,
  };
}

// Live details from the league's scoreboard: situation (down & distance, outs), last play, chance to win.
function ymdOf(date) { return fmtDate(new Date(date), "yyyyMMdd"); }
async function liveInfo(g) {
  const tries = g.league === "cfb" ? ["", "groups=80", "groups=81"] : g.league === "cbb" ? ["", "groups=50"] : [""];
  for (const extra of tries) {
    const q = `dates=${ymdOf(g.date)}${extra ? "&" + extra : ""}${g.league === "cfb" || g.league === "cbb" ? "&limit=400" : ""}`;
    const data = await getJSON(`${ESPN}/${PATHS[g.league]}/scoreboard?${q}`);
    const ev = (data.events || []).find(e => String(e.id) === g.id);
    if (ev) return liveFromEvent(ev, g);
  }
  return null;
}
function liveFromEvent(ev, g) {
  {
    const comp = (ev.competitions || [])[0] || {};
    const sit = comp.situation || {};
    const st = (comp.status || ev.status || {}).type || {};
    const lp = sit.lastPlay || {};
    const prob = lp.probability || sit.probability || null;
    const home = (comp.competitors || []).find(c => c.homeAway === "home") || {};
    const away = (comp.competitors || []).find(c => c.homeAway === "away") || {};
    let situation = sit.downDistanceText || sit.shortDownDistanceText || "";
    if (g.league === "mlb" && sit.outs != null) {
      const on = [sit.onFirst && "1st", sit.onSecond && "2nd", sit.onThird && "3rd"].filter(Boolean);
      situation = `${sit.outs} out${sit.outs === 1 ? "" : "s"} · ${on.length ? "on " + on.join(" & ") : "bases empty"}`;
    }
    const myHome = String(home.id || (home.team || {}).id) === g.myId;
    const homePct = prob && prob.homeWinPercentage != null ? Number(prob.homeWinPercentage) : null;
    return {
      detail: st.shortDetail || st.detail || g.detail, state: st.state || g.state,
      homeScore: scoreOf(home), awayScore: scoreOf(away),
      situation, possession: sit.possession ? String(sit.possession) : "",
      lastPlay: (lp.text || "").replace(/\s+/g, " ").trim(),
      myWinPct: homePct == null ? null : Math.round(100 * (myHome ? homePct : 1 - homePct - (prob.tiePercentage || 0))),
    };
  }
}

// ESPN's team page jumps to the NEXT game once a game starts, so also check today's scoreboard
// for each league: a favorite's live game (or one that just ended) wins over the team page's next game.
async function todaysGames(ok) {
  const now = Date.now(), dates = [ymdOf(now)];
  if (new Date().getHours() < 5) dates.push(ymdOf(now - 864e5));    // late games from last night
  for (const lg of [...new Set(ok.map(r => r.fav.league))]) {
    const mine = ok.filter(r => r.fav.league === lg && r.myId);
    if (!mine.length) continue;
    const extras = lg === "cfb" ? ["groups=80&limit=400", "groups=81&limit=400"] : lg === "cbb" ? ["groups=50&limit=400"] : [""];
    const events = [];
    for (const d of dates) for (const x of extras) {
      if (lg === "cfb" && x.startsWith("groups=81") && mine.every(r => events.some(e => hasTeam(e, r.myId)))) continue;
      try { events.push(...((await getJSON(`${ESPN}/${PATHS[lg]}/scoreboard?dates=${d}${x ? "&" + x : ""}`)).events || [])); } catch (e) { /* keep the team page's game */ }
    }
    for (const r of mine) {
      const theirs = events.filter(e => hasTeam(e, r.myId));
      const stateOf = e => (((e.competitions || [])[0] || {}).status || e.status || {}).type || {};
      const live = theirs.find(e => stateOf(e).state === "in");
      const ended = theirs.filter(e => stateOf(e).state === "post" && now - Date.parse(e.date) < 18 * HOUR).sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0];
      const pick = live || (r.none || r.state !== "in" ? ended : null);
      if (!pick || String(pick.id) === r.id) { if (live && String(live.id) === r.id) r.live = liveFromEvent(live, r); continue; }
      const g = eventToGame(pick, r.fav, r.teamObj);
      if (stateOf(pick).state === "in") g.live = liveFromEvent(pick, g);
      Object.keys(r).forEach(k => delete r[k]); Object.assign(r, g);
    }
  }
}
function hasTeam(e, id) { return (((e.competitions || [])[0] || {}).competitors || []).some(c => String(c.id || (c.team || {}).id) === String(id)); }

async function loadAll() {
  const results = await Promise.all(TEAMS.map(f => loadTeamGame(f).catch(e => ({ fav: f, error: String(e) }))));
  const ok = results.filter(r => !r.error);
  if (!ok.length && results.length) {
    // Offline or ESPN down: show the last good data.
    if (fm.fileExists(DATA_CACHE)) {
      const cached = JSON.parse(fm.readString(DATA_CACHE));
      cached.offline = true;
      return cached;
    }
    return { games: [], offline: true, at: Date.now(), failed: results.length, error: results[0] && results[0].error };
  }
  await todaysGames(ok);
  // Two favorites playing each other show once.
  const seen = new Set();
  const games = ok.filter(g => !g.none && (seen.has(g.id) ? false : seen.add(g.id)));
  // Live games: add the scoreboard's details (and its fresher score).
  await Promise.all(games.filter(g => g.state === "in").map(async g => {
    try {
      const li = g.live || await liveInfo(g);
      if (!li) return;
      g.live = li; g.detail = li.detail || g.detail; g.state = li.state || g.state;
      if (li.homeScore !== "") g.home.score = li.homeScore;
      if (li.awayScore !== "") g.away.score = li.awayScore;
    } catch (e) { /* the basic score still shows */ }
  }));
  games.forEach(g => delete g.teamObj);
  const out = { games, at: Date.now(), failed: results.length - ok.length };
  fm.writeString(DATA_CACHE, JSON.stringify(out));
  return out;
}

// ------------------------------------------------------------ ordering
const HOUR = 36e5;
function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
function rank(g, now) {
  const d = new Date(g.date);
  if (g.state === "in") return 0;                                   // live
  if (g.state === "pre" && sameDay(d, now)) return 1;               // later today
  if (g.state === "post" && now - d < 18 * HOUR) return 2;          // just finished
  if (g.state === "pre") return 3;                                  // coming up
  return 4;                                                         // older result
}
function ordered(games) {
  const now = new Date();
  // Within a group: upcoming games soonest first, finished games most recent first.
  const key = g => {
    const r = rank(g, now), t = new Date(g.date).getTime();
    return [r, r === 2 || r === 4 ? -t : t];
  };
  return games.slice().sort((a, b) => {
    const ka = key(a), kb = key(b);
    return ka[0] - kb[0] || ka[1] - kb[1];
  });
}

// ------------------------------------------------------------ formatting
function fmtDate(date, pattern) { const df = new DateFormatter(); df.dateFormat = pattern; return df.string(date); }
function whenText(g) {
  const d = new Date(g.date), now = new Date();
  const tomorrow = new Date(now.getTime() + 24 * HOUR);
  const day = sameDay(d, now) ? "" : sameDay(d, tomorrow) ? "Tmrw " : fmtDate(d, "EEE ");
  return g.tbd ? `${day || "Today "}TBD`.trim() : `${day}${fmtDate(d, "h:mm a")}`;
}
function statusText(g) {
  if (g.state === "in") return g.detail || "Live";
  if (g.state === "post") return /final/i.test(g.detail) ? g.detail.replace(/^Final\/?/, "Final ").trim() : (g.detail || "Final");
  return whenText(g);
}
const label = t => (t.rank ? `#${t.rank} ` : "") + t.abbr;

async function logo(url, size) {
  if (!url) return null;
  const file = fm.joinPath(CACHE_DIR, "logo-" + url.replace(/[^a-z0-9]/gi, "").slice(-60) + ".png");
  try {
    if (fm.fileExists(file)) return fm.readImage(file);
    const img = await new Request(url).loadImage();
    fm.writeImage(file, img);
    return img;
  } catch (e) { return null; }
}

// ------------------------------------------------------------ layouts
function header(w, data, size = 11) {
  const h = w.addStack();
  h.layoutHorizontally(); h.centerAlignContent();
  const t = h.addText("SPORTS DIGEST");
  t.font = Font.boldSystemFont(size); t.textColor = ACCENT;
  h.addSpacer();
  if (ACCOUNT.state === "expired") {
    const u = h.addText("Tap to sign in"); u.font = Font.systemFont(size - 1); u.textColor = RED;
  } else refreshTag(h, data, size - 1, data.offline ? "Offline" : "");
}

async function teamLine(stack, t, g, logoSize, fontSize, showScore) {
  const row = stack.addStack();
  row.layoutHorizontally(); row.centerAlignContent(); row.spacing = 6;
  const img = await logo(t.logo, logoSize);
  if (img) { const wi = row.addImage(img); wi.imageSize = new Size(logoSize, logoSize); }
  const won = g.state === "post" && t.winner;
  const mine = t.id === g.myId;
  const n = row.addText(label(t));
  n.font = (won || mine) ? Font.boldSystemFont(fontSize) : Font.mediumSystemFont(fontSize);
  n.textColor = INK; n.lineLimit = 1;
  row.addSpacer();
  if (showScore) {
    const s = row.addText(t.score || "0");
    s.font = won || g.state === "in" ? Font.boldSystemFont(fontSize) : Font.systemFont(fontSize);
    s.textColor = g.state === "post" && !won ? MUTED : INK;
  }
}

async function bigGame(w, g) {
  const showScore = g.state !== "pre";
  await teamLine(w, g.away, g, 26, 17, showScore);
  w.addSpacer(4);
  await teamLine(w, g.home, g, 26, 17, showScore);
  w.addSpacer(6);
  const s = w.addText((g.state === "in" ? "● " : "") + statusText(g));
  s.font = Font.semiboldSystemFont(12); s.textColor = g.state === "in" ? LIVE : INK; s.lineLimit = 1;
  const meta = [LEAGUE_NAMES[g.league], g.state === "pre" ? g.tv : ""].filter(Boolean).join(" · ");
  if (meta) { const m = w.addText(meta); m.font = Font.systemFont(10); m.textColor = MUTED; m.lineLimit = 1; }
}

async function gameRow(w, g, compact) {
  const row = w.addStack();
  row.layoutHorizontally(); row.centerAlignContent(); row.spacing = 6;
  row.url = gameUrl(g);
  const showScore = g.state !== "pre";
  for (const [i, t] of [[0, g.away], [1, g.home]]) {
    if (i === 1) { const at = row.addText(showScore ? "–" : "@"); at.font = Font.systemFont(13); at.textColor = MUTED; }
    const img = await logo(t.logo, 20);
    const side = row.addStack(); side.layoutHorizontally(); side.centerAlignContent(); side.spacing = 4;
    if (img && i === 0) { const wi = side.addImage(img); wi.imageSize = new Size(20, 20); }
    if (i === 1 && showScore) { const sc = side.addText(t.score || "0"); sc.font = Font.boldSystemFont(14); sc.textColor = g.state === "post" && !t.winner ? MUTED : INK; }
    const n = side.addText(label(t));
    n.font = (t.id === g.myId) ? Font.boldSystemFont(14) : Font.mediumSystemFont(14); n.textColor = INK; n.lineLimit = 1;
    if (i === 0 && showScore) { const sc = side.addText(t.score || "0"); sc.font = Font.boldSystemFont(14); sc.textColor = g.state === "post" && !t.winner ? MUTED : INK; }
    if (img && i === 1) { const wi = side.addImage(img); wi.imageSize = new Size(20, 20); }
  }
  row.addSpacer();
  const right = row.addStack(); right.layoutVertically();
  const s = right.addText((g.state === "in" ? "● " : "") + statusText(g));
  s.font = Font.semiboldSystemFont(12); s.textColor = g.state === "in" ? LIVE : INK; s.lineLimit = 1; s.rightAlignText();
  if (!compact) {
    const meta = [LEAGUE_NAMES[g.league], g.state === "pre" ? g.tv : ""].filter(Boolean).join(" · ");
    const m = right.addText(meta); m.font = Font.systemFont(10); m.textColor = MUTED; m.lineLimit = 1; m.rightAlignText();
  }
}

function emptyMessage(w, data) {
  const t = w.addText(data.offline ? "Can't reach ESPN right now. It'll try again soon."
    : ACCOUNT.error && !TEAMS.length ? "Couldn't load your teams. Open Scriptable and run the script to see why."
    : ACCOUNT.noSettings ? "Pick your teams in the Sports Digest app."
    : TEAMS.length ? "No upcoming games for your teams."
    : ACCOUNT.favCount ? "Your favorites are golfers, drivers or fighters; the widget shows team games."
    : ACCOUNT.state !== "off" ? "Add favorite teams in the app's My Teams screen." : "Add your teams at the top of the script.");
  t.font = Font.systemFont(13); t.textColor = MUTED;
}

// "↻ 10:42 PM": tap to fetch fresh scores (opens Scriptable; iPhone decides when the home screen redraws).
// Works on medium and large widgets; small and Lock Screen widgets have only one tap target.
const REFRESH_URL = () => URLScheme.forRunningScript() + "?refresh=1";
function refreshTag(stack, data, size, prefix) {
  const r = stack.addStack(); r.url = REFRESH_URL();
  const t = r.addText(`↻ ${prefix ? prefix + " · " : ""}${fmtDate(new Date(data.at), "h:mm a")}`);
  t.font = Font.systemFont(size); t.textColor = MUTED; t.lineLimit = 1;
}

// ------------------------------------------------------------ live layouts
const gameUrl = g => APP_URL ? APP_URL.replace(/\/?$/, "/") + "#game/" + g.league + ":" + g.id : (g.link || "https://www.espn.com");
const scoreText = g => `${label(g.away)} ${g.away.score}–${g.home.score} ${label(g.home)}`;
// "4:12 - 3rd" -> "Q3 4:12" (football, NBA), "P2 10:32" (hockey), "H2 12:34" (college hoops). Halftime, End of 3rd, etc. stay as they are.
function shortDetail(g) {
  const d = g.detail || "Live";
  const m = d.match(/^([\d:.]+) - (\d)(?:st|nd|rd|th)(?:\s+(?:Half|Quarter|Period))?$/i);
  if (m) return `${g.league === "nhl" ? "P" : g.league === "cbb" ? "H" : "Q"}${m[2]} ${m[1]}`;
  const ot = d.match(/^([\d:.]+) - (\d*OT)$/i);
  return ot ? `${ot[2]} ${ot[1]}` : d;
}

function liveTag(stack, g, size, extra) {
  const t = stack.addText("● LIVE · " + shortDetail(g) + (extra ? " · " + extra : ""));
  t.font = Font.heavySystemFont(size); t.textColor = LIVE; t.lineLimit = 1; t.minimumScaleFactor = 0.7;
}
function winBar(stack, pct, width) {
  const dc = new DrawContext(); dc.size = new Size(width, 6); dc.opaque = false; dc.respectScreenScale = true;
  const track = new Path(); track.addRoundedRect(new Rect(0, 0, width, 6), 3, 3); dc.addPath(track); dc.setFillColor(TRACK); dc.fillPath();
  const fill = new Path(); fill.addRoundedRect(new Rect(0, 0, Math.max(6, Math.round(width * pct / 100)), 6), 3, 3); dc.addPath(fill); dc.setFillColor(BLUE); dc.fillPath();
  const img = stack.addImage(dc.getImage()); img.imageSize = new Size(width, 6);
}
function scoreLine(stack, t, g, nameSize, scoreSize, useName) {
  const row = stack.addStack(); row.layoutHorizontally(); row.centerAlignContent();
  const n = row.addText(useName ? `${t.name}` : label(t));
  n.font = t.id === g.myId ? Font.boldSystemFont(nameSize) : Font.semiboldSystemFont(nameSize); n.textColor = INK; n.lineLimit = 1; n.minimumScaleFactor = 0.7;
  if (g.live && g.live.possession && g.live.possession === t.id) { row.addSpacer(5); const b = row.addText("🏈"); b.font = Font.systemFont(Math.max(9, nameSize - 4)); }
  row.addSpacer();
  const other = t === g.home ? g.away : g.home;
  const sc = row.addText(t.score || "0");
  sc.font = Font.heavySystemFont(scoreSize); sc.textColor = Number(t.score || 0) >= Number(other.score || 0) ? INK : MUTED;
}
function small(stack, text, size, color, lines) {
  const t = stack.addText(text); t.font = Font.systemFont(size); t.textColor = color || MUTED; t.lineLimit = lines || 1; t.minimumScaleFactor = 0.8; return t;
}
function chanceText(g) { return g.live && g.live.myWinPct != null ? `${g.myAbbr || "Your team"} ${g.live.myWinPct}% to win` : ""; }
function lastPlayPanel(stack, g, size, lines) {
  if (!g.live || !g.live.lastPlay) return;
  const p = stack.addStack(); p.layoutVertically(); p.backgroundColor = PANEL; p.cornerRadius = 8; p.setPadding(5, 7, 5, 7);
  const t = p.addText("Last play  " + g.live.lastPlay); t.font = Font.systemFont(size); t.textColor = INK; t.lineLimit = lines;
}

async function smallLive(w, g, others) {
  liveTag(w, g, 10);
  w.addSpacer(5);
  scoreLine(w, g.away, g, 15, 24);
  scoreLine(w, g.home, g, 15, 24);
  w.addSpacer(4);
  const li = g.live || {};
  if (li.situation) small(w, li.situation, 11);
  if (li.myWinPct != null) { w.addSpacer(3); winBar(w, li.myWinPct, 128); w.addSpacer(2); small(w, chanceText(g), 10); }
  w.addSpacer();
  if (others.length) small(w, `+ ${scoreText(others[0])}${others.length > 1 ? ` (+${others.length - 1})` : ""} · tap to switch`, 9);
}

function liveColumn(col, g, compact) {
  col.layoutVertically();
  col.size = new Size(compact ? 140 : 150, 0);   // fixed width so the scores never get squeezed
  col.url = gameUrl(g);
  liveTag(col, g, compact ? 9 : 10);
  col.addSpacer(4);
  scoreLine(col, g.away, g, compact ? 14 : 16, compact ? 22 : 26, !compact);
  scoreLine(col, g.home, g, compact ? 14 : 16, compact ? 22 : 26, !compact);
  col.addSpacer(4);
  const li = g.live || {};
  if (li.situation) small(col, li.situation, 11);
  if (li.myWinPct != null) { col.addSpacer(3); winBar(col, li.myWinPct, compact ? 128 : 140); col.addSpacer(2); small(col, chanceText(g) + (g.tv && !compact ? " · " + g.tv : ""), 10); }
}

async function mediumLive(w, live, data) {
  w.setPadding(12, 14, 12, 14);
  const row = w.addStack(); row.layoutHorizontally(); row.topAlignContent();
  if (live.length >= 2) {
    liveColumn(row.addStack(), live[0], true);
    row.addSpacer(16);
    liveColumn(row.addStack(), live[1], true);
    w.addSpacer();
    const foot = w.addStack(); foot.layoutHorizontally();
    if (live.length > 2) small(foot, `+${live.length - 2} more live`, 10);
    foot.addSpacer(); refreshTag(foot, data, 10);
    return;
  }
  const g = live[0];
  liveColumn(row.addStack(), g, false);
  row.addSpacer(14);
  const right = row.addStack(); right.layoutVertically(); right.url = gameUrl(g);
  lastPlayPanel(right, g, 12, 4);
  right.addSpacer(6);
  refreshTag(right, data, 10, "Updated");
  w.addSpacer();
}

async function largeLive(w, live, rest, data) {
  w.setPadding(14, 16, 14, 16);
  header(w, data, 11);
  w.addSpacer(8);
  const shown = live.slice(0, 2);
  for (let i = 0; i < shown.length; i++) {
    const g = shown[i];
    if (i) w.addSpacer(10);
    const box = w.addStack(); box.layoutVertically(); box.url = gameUrl(g);
    liveTag(box, g, 11, g.tv);
    box.addSpacer(4);
    scoreLine(box, g.away, g, 17, 28, true);
    scoreLine(box, g.home, g, 17, 28, true);
    const li = g.live || {};
    const meta = [li.situation, li.myWinPct != null ? chanceText(g) : ""].filter(Boolean).join(" · ");
    if (meta) { box.addSpacer(3); small(box, meta, 12); }
    if (li.myWinPct != null) { box.addSpacer(3); winBar(box, li.myWinPct, 296); }
    if (li.lastPlay) { box.addSpacer(6); lastPlayPanel(box, g, 12, shown.length > 1 ? 2 : 3); }
  }
  const more = [...live.slice(2), ...rest].slice(0, shown.length > 1 ? 2 : 4);
  if (more.length) {
    w.addSpacer(10);
    for (let i = 0; i < more.length; i++) { if (i) w.addSpacer(6); await gameRow(w, more[i], true); }
  }
  w.addSpacer();
}

function countdown(w, g) {
  small(w, "NEXT · " + (sameDay(new Date(g.date), new Date()) ? "TODAY" : fmtDate(new Date(g.date), "EEE").toUpperCase()), 10);
  w.addSpacer(3);
  const m = w.addText(`${g.away.name} @ ${g.home.name}`); m.font = Font.boldSystemFont(15); m.textColor = INK; m.lineLimit = 2; m.minimumScaleFactor = 0.7;
  w.addSpacer(4);
  // iOS's countdown keeps running after kickoff (it would count up if iOS doesn't redraw the widget in time),
  // so in the last hour show the start time instead of a countdown.
  const soon = new Date(g.date) - Date.now() < HOUR;
  if (!g.tbd && !soon) { const d = w.addDate(new Date(g.date)); d.applyRelativeStyle(); d.font = Font.heavySystemFont(22); d.textColor = INK; d.minimumScaleFactor = 0.6; }
  if (!g.tbd && soon) { const t = w.addText(fmtDate(new Date(g.date), "h:mm a")); t.font = Font.heavySystemFont(22); t.textColor = INK; t.minimumScaleFactor = 0.6; }
  small(w, [soon && !g.tbd ? "Starts" : whenText(g), g.tv].filter(Boolean).join(" · "), 10);
}

async function buildWidget(data, family) {
  const w = new ListWidget();
  const all = ordered(data.games || []);
  const live = liveGames(all);
  const rest = all.filter(g => g.state !== "in");
  const games = [...live, ...rest];
  w.url = ACCOUNT.state === "expired" ? URLScheme.forRunningScript()
        : live.length >= 2 ? URLScheme.forRunningScript() + "?switch=1"
        : live.length === 1 ? gameUrl(live[0])
        : APP_URL || (games[0] && games[0].link) || "https://www.espn.com";
  // Ask iOS to refresh sooner during live games (iOS decides the exact timing, and limits refreshes per day).
  // Before a game: aim the next refresh at kickoff, so the live view shows up as soon as it starts.
  const nextStart = Math.min(...games.filter(g => g.state === "pre" && !g.tbd).map(g => +new Date(g.date)).filter(t => t > Date.now() - 30 * 60e3), Infinity);
  let refreshMin = live.length ? 5 : nextStart - Date.now() < 2 * HOUR ? 15 : 60;
  let refreshAt = Date.now() + refreshMin * 60e3;
  if (!live.length && nextStart !== Infinity) {
    if (nextStart <= Date.now()) refreshAt = Date.now() + 3 * 60e3;                  // past start, not live yet: check again soon
    else if (nextStart + 60e3 < refreshAt) refreshAt = nextStart + 60e3;               // a minute after kickoff
  }
  w.refreshAfterDate = new Date(refreshAt);

  // Lock screen
  if (family === "accessoryInline") {
    w.setPadding(0, 0, 0, 0);
    const g = games[0];
    w.addText(g ? `${label(g.away)} ${g.state !== "pre" ? g.away.score + "–" + g.home.score + " " : "@ "}${label(g.home)} · ${g.state === "in" ? shortDetail(g) : statusText(g)}` : "No games");
    return w;
  }
  if (family === "accessoryCircular") {
    w.setPadding(0, 0, 0, 0);
    const g = games[0];
    w.addSpacer();
    if (g && g.state === "in") {
      const top = w.addText(g.myAbbr || ""); top.font = Font.systemFont(9); top.centerAlignText();
      const a = w.addText(`${g.away.score}-${g.home.score}`); a.font = Font.boldSystemFont(14); a.centerAlignText(); a.minimumScaleFactor = 0.6;
      const b = w.addText(shortDetail(g).split(" ")[0]); b.font = Font.systemFont(9); b.centerAlignText(); b.minimumScaleFactor = 0.7;
    } else {
      const a = w.addText(g ? (g.state === "pre" ? (g.myAbbr || "") : `${g.away.score}-${g.home.score}`) : "—");
      a.font = Font.boldSystemFont(14); a.centerAlignText(); a.minimumScaleFactor = 0.6;
      const b = w.addText(g ? (g.state === "pre" ? fmtDate(new Date(g.date), "h:mm") : "F") : "");
      b.font = Font.systemFont(10); b.centerAlignText();
    }
    w.addSpacer();
    return w;
  }
  if (family === "accessoryRectangular") {
    w.setPadding(0, 0, 0, 0);
    if (!games.length) {
      const t = w.addText("Sports Digest"); t.font = Font.boldSystemFont(14);
      emptyMessage(w, data); return w;
    }
    const g = games[0];
    if (g.state === "in") {
      const st = w.addText("● " + shortDetail(g)); st.font = Font.boldSystemFont(12); st.lineLimit = 1;
      const line = w.addText(`${label(g.away)} ${g.away.score} · ${label(g.home)} ${g.home.score}`);
      line.font = Font.boldSystemFont(15); line.lineLimit = 1; line.minimumScaleFactor = 0.7;
      const li = g.live || {};
      const sub = li.situation || (li.myWinPct != null ? chanceText(g) : "") || (live[1] ? "Also: " + scoreText(live[1]) : "");
      if (sub) { const x = w.addText(sub); x.font = Font.systemFont(11); x.lineLimit = 1; x.minimumScaleFactor = 0.8; x.textOpacity = 0.8; }
      return w;
    }
    const line = w.addText(`${label(g.away)} ${g.state !== "pre" ? g.away.score + " – " + g.home.score + " " : "@ "}${label(g.home)}`);
    line.font = Font.boldSystemFont(15); line.lineLimit = 1; line.minimumScaleFactor = 0.7;
    const st = w.addText(statusText(g));
    st.font = Font.systemFont(13); st.lineLimit = 1;
    const n = games[1];
    if (n) {
      const nx = w.addText(`Next: ${label(n.away)} ${n.state !== "pre" ? n.away.score + "–" + n.home.score + " " : "@ "}${label(n.home)} · ${statusText(n)}`);
      nx.font = Font.systemFont(11); nx.lineLimit = 1; nx.minimumScaleFactor = 0.8; nx.textOpacity = 0.75;
    }
    return w;
  }

  // Home screen
  w.backgroundColor = BG;

  if (family === "small") {
    w.setPadding(12, 12, 12, 12);
    if (live.length) { await smallLive(w, live[0], live.slice(1)); return w; }
    header(w, data, 9);
    w.addSpacer(8);
    if (!games.length) { emptyMessage(w, data); w.addSpacer(); return w; }
    const g = games[0];
    if (g.state === "pre" && new Date(g.date) - Date.now() < 24 * HOUR) { countdown(w, g); w.addSpacer(); return w; }
    await bigGame(w, g);
    w.addSpacer();
    if (games.length > 1) {
      const more = w.addText(`+${games.length - 1} more`);
      more.font = Font.systemFont(10); more.textColor = MUTED;
    }
    return w;
  }

  if (family === "medium" && live.length) { await mediumLive(w, live, data); return w; }
  if ((family === "large" || family === "extraLarge") && live.length) { await largeLive(w, live, rest, data); return w; }

  const max = family === "medium" ? 3 : family === "extraLarge" ? 8 : 6;
  w.setPadding(12, 14, 12, 14);
  header(w, data, 11);
  w.addSpacer(family === "medium" ? 6 : 10);
  if (!games.length) { emptyMessage(w, data); w.addSpacer(); return w; }
  const list = games.slice(0, max);
  for (let i = 0; i < list.length; i++) {
    if (i) w.addSpacer(family === "medium" ? 6 : 10);
    await gameRow(w, list[i], family === "medium");
  }
  w.addSpacer();
  return w;
}

// Tapping the small or Lock Screen widget during two live games: choose which one it shows.
async function switchGame() {
  let games = [];
  try { games = JSON.parse(fm.readString(DATA_CACHE)).games || []; } catch (e) { /* nothing cached */ }
  const live = liveGames(games);
  if (live.length < 2) { await tell("One game on", live.length ? "Only one of your teams is playing right now." : "None of your teams are playing right now."); return; }
  const a = new Alert();
  a.title = "Show which game?";
  a.message = "The small and Lock Screen widgets switch at their next refresh (usually within a few minutes).";
  live.forEach((g, i) => a.addAction(`${i === 0 ? "✓ " : ""}${scoreText(g)} · ${shortDetail(g)}`));
  a.addCancelAction("Cancel");
  const i = await a.presentSheet();
  if (i >= 0) setPin(live[i].id);
}

// ------------------------------------------------------------ run
await selfUpdate();
const QP = (typeof args !== "undefined" && args.queryParameters) ? args.queryParameters : {};
// Opened by tapping the widget during two live games: just the switch menu.
const switching = !config.runsInWidget && !!QP.switch;
if (switching) await switchGame();
// Inside the Scriptable app, show the sign-in menu first.
const refreshing = !config.runsInWidget && !!QP.refresh;   // tapped "↻" on the widget: just fetch fresh scores
const proceed = switching ? false : (config.runsInWidget || refreshing) ? true : await menu();

if (proceed) {
  if (param) {
    TEAMS = parseTeams(param);
  } else {
    ACCOUNT = await accountTeams();
    TEAMS = ACCOUNT.teams ? parseTeams(ACCOUNT.teams.join(",")) : parseTeams(MY_TEAMS.join(","));
  }

  const data = await loadAll();
  const family = config.widgetFamily || "medium";
  // Inside the Scriptable app: say plainly what's wrong, if anything.
  if (!config.runsInWidget && !refreshing) {
    const problems = [];
    if (ACCOUNT.error) problems.push(`Loading your teams failed: ${ACCOUNT.error}`);
    if (ACCOUNT.state === "ok" && ACCOUNT.favCount && !TEAMS.length) problems.push("None of your favorites matched a team. In the app's My Teams, pick teams from the dropdowns.");
    if (data.offline) problems.push(`Couldn't get games from ESPN${data.error ? `: ${data.error}` : ""}.`);
    if (problems.length) await tell("Widget check", problems.join("\n\n"));
  }
  const widget = await buildWidget(data, family);
  if (config.runsInWidget) {
    Script.setWidget(widget);
  } else {
    // Run inside Scriptable: show a preview.
    if (family === "small") await widget.presentSmall();
    else if (family === "large") await widget.presentLarge();
    else await widget.presentMedium();
  }
}
Script.complete();
