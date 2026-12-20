// Sports Digest "teams" function: gives the app each league's team list from ESPN,
// with conferences for college teams. (Browsers can't read ESPN's team lists directly,
// so Supabase fetches them instead.) Only these leagues are allowed.
const PATHS: Record<string, string> = {
  nfl: "football/nfl",
  nba: "basketball/nba",
  wnba: "basketball/wnba",
  nhl: "hockey/nhl",
  mlb: "baseball/mlb",
  cfb: "football/college-football",
  cbb: "basketball/mens-college-basketball",
  chk: "hockey/mens-college-hockey",
  // Individual sports: the list is people (golfers, drivers, fighters), not teams.
  pga: "golf/pga",
  f1: "racing/f1",
  nascar: "racing/nascar-premier",
  ufc: "mma/ufc",
};
// College conferences come from ESPN standings: [standings group, label prefix]
const CONF_GROUPS: Record<string, [string, string][]> = {
  cfb: [["80", "FBS"], ["81", "FCS"]],
  cbb: [["50", ""]],
  chk: [["", ""]],   // college hockey: the standings list every conference without a group
};
// Pro leagues: divisions (e.g. "AFC North", "AL Central", "West · Pacific")
const DIVISIONS = new Set(["nfl", "nba", "nhl", "mlb"]);
// Shown first in the conference list
const MAJOR = ["SEC", "Big Ten", "Big 12", "ACC"];
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "*" };
const cache = new Map<string, { at: number; body: string }>();

async function espn(url: string) {
  const r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`ESPN ${r.status}`);
  return r.json();
}

// team id -> conference name, e.g. "Big Ten" or "FCS · Missouri Valley"
async function conferences(league: string): Promise<Map<string, { conf: string; team: any }>> {
  const out = new Map<string, { conf: string; team: any }>();
  for (const [group, prefix] of CONF_GROUPS[league] ?? []) {
    try {
      const data = await espn(`https://site.api.espn.com/apis/v2/sports/${PATHS[league]}/standings${group ? `?group=${group}` : ""}`);
      for (const conf of data?.children ?? []) {
        const name = String(conf.shortName || conf.abbreviation || conf.name || "Other");
        const label = prefix && prefix !== "FBS" ? `${prefix} · ${name}` : name;
        const walk = (node: any) => {
          for (const e of node?.standings?.entries ?? []) if (e?.team?.id && !out.has(String(e.team.id))) out.set(String(e.team.id), { conf: label, team: e.team });
          for (const c of node?.children ?? []) walk(c);   // some conferences are split into divisions
        };
        walk(conf);
      }
    } catch { /* teams just show without a conference */ }
  }
  return out;
}

// team id -> division, e.g. "NFC North"
async function divisions(league: string): Promise<Map<string, { conf: string; team: any }>> {
  const out = new Map<string, { conf: string; team: any }>();
  try {
    const data = await espn(`https://site.api.espn.com/apis/v2/sports/${PATHS[league]}/standings?level=3`);
    for (const conf of data?.children ?? []) {
      const confShort = String(conf.name || "").replace(/ern Conference$/, "").replace(/ Conference$/, "");   // "Eastern Conference" -> "East"
      for (const div of conf?.children ?? []) {
        let name = String(div.name || "");
        if (league === "mlb") name = name.replace("American League", "AL").replace("National League", "NL");
        else if (league === "nhl" || league === "nba") name = `${confShort} · ${name.replace(/ Division$/, "")}`;
        for (const e of div?.standings?.entries ?? []) if (e?.team?.id) out.set(String(e.team.id), { conf: name, team: e.team });
      }
    }
  } catch { /* no divisions */ }
  return out;
}

// Golfers who played this season's recent tournaments (and this week's field), F1 / NASCAR drivers in the
// standings, and every fighter on this year's UFC cards (plus last year's early in the year).
// Also returns "featured": a few big names for one-tap quick picks in My Teams.
async function athletes(league: string): Promise<{ list: any[]; featured: string[] }> {
  const people = new Map<string, any>();
  let featured: string[] = [];
  const add = (a: any, id?: string) => {
    const name = a?.displayName || a?.fullName;
    if (name && !people.has(name)) people.set(name, { id: String(id || a.id || name), name, abbr: "", nick: "", short: a.shortName || "", location: "", logo: a?.flag?.href || "", conf: "" });
  };
  if (league === "f1" || league === "nascar") {
    const data = await espn(`https://site.api.espn.com/apis/v2/sports/${PATHS[league]}/standings`);
    const drivers = (data?.children ?? []).find((c: any) => !/constructor/i.test(c.name || "")) ?? data?.children?.[0];
    for (const e of drivers?.standings?.entries ?? []) add(e.athlete, e.athlete?.id);
    featured = (drivers?.standings?.entries ?? []).slice(0, 8).map((e: any) => e.athlete?.displayName).filter(Boolean);   // standings order
  } else {
    const SB = `https://site.api.espn.com/apis/site/v2/sports/${PATHS[league]}/scoreboard`;
    const fromBoard = (data: any) => { for (const ev of data?.events ?? []) for (const c of ev?.competitions ?? []) for (const p of c?.competitors ?? []) add(p.athlete, p.id); };
    const now = new Date();
    if (league === "ufc") {
      // One call per year returns every card with its full fight list.
      const years = [now.getUTCFullYear(), ...(now.getUTCMonth() < 4 ? [now.getUTCFullYear() - 1] : [])];
      const evs: any[] = [];
      for (const y of years) { const b = await espn(`${SB}?dates=${y}`).catch(() => null); fromBoard(b); evs.push(...(b?.events ?? [])); }
      // Quick picks: the main-event fighters of the last 3 cards and the next 2 (main event = both last names in the card's name).
      const last = (n: string) => (n || "").split(" ").pop()!.toLowerCase();
      const mains = evs.sort((a, b) => Date.parse(a.date) - Date.parse(b.date)).map(e => {
        const title = String(e.name || e.shortName || "").toLowerCase();
        const c = (e.competitions ?? []).find((c: any) => (c.competitors ?? []).length === 2 && c.competitors.every((p: any) => title.includes(last(p.athlete?.displayName))));
        return { at: Date.parse(e.date), names: c ? c.competitors.map((p: any) => p.athlete?.displayName).filter(Boolean) : [] };
      }).filter(m => m.names.length);
      const past = mains.filter(m => m.at < now.getTime()).slice(-3).reverse(), next = mains.filter(m => m.at >= now.getTime()).slice(0, 2);
      featured = [...new Set([...next, ...past].flatMap(m => m.names))].slice(0, 10);
    } else {
      // Golf: this week's field, then the fields of the last 20 finished tournaments (so the majors stay in through the fall).
      const cur = await espn(SB).catch(() => null);
      fromBoard(cur);
      const done = ((cur?.leagues?.[0]?.calendar ?? []) as any[])
        .filter(c => c?.id && Date.parse(c.endDate) < now.getTime()).slice(-20);
      const ymd = (iso: string) => iso.slice(0, 10).replace(/-/g, "");
      const top10 = new Map<string, number>();   // golfer -> top-10 finishes in these events
      const tally = (b: any, id: string) => {
        const ev = (b?.events ?? []).find((e: any) => String(e.id) === String(id)) ?? (b?.events ?? [])[0];
        const cs = [...(ev?.competitions?.[0]?.competitors ?? [])].sort((x: any, y: any) => (x.order ?? x.sortOrder ?? 999) - (y.order ?? y.sortOrder ?? 999));
        for (const c of cs.slice(0, 10)) { const n = c.athlete?.displayName; if (n) top10.set(n, (top10.get(n) ?? 0) + 1); }
      };
      await Promise.all(done.map(async c => {
        let b = await espn(`${SB}?event=${c.id}`).catch(() => null);
        if (!(b?.events ?? []).some((e: any) => String(e.id) === String(c.id))) b = await espn(`${SB}?dates=${ymd(c.startDate)}`).catch(() => null);
        fromBoard(b); tally(b, c.id);
      }));
      // Quick picks: the golfers with the most top-10 finishes in those tournaments.
      featured = [...top10.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(e => e[0]);
    }
  }
  return { list: [...people.values()], featured };
}

// ---- Team page: ?league=nfl&team=16 -> info, roster (with injuries), recent/upcoming games, news.
const SITE = "https://site.api.espn.com/apis/site/v2/sports";
const scoreOf = (s: any) => s == null ? null : typeof s === "object" ? (s.displayValue ?? s.value ?? null) : s;
function schedGames(data: any, teamId: string) {
  return (data?.events ?? []).map((e: any) => {
    const c = e.competitions?.[0] ?? {};
    const cs = c.competitors ?? [];
    const me = cs.find((x: any) => String(x.team?.id ?? x.id) === teamId) ?? cs[0] ?? {};
    const op = cs.find((x: any) => x !== me) ?? {};
    const st = c.status?.type ?? e.status?.type ?? {};
    const ms = scoreOf(me.score), os = scoreOf(op.score);
    return {
      id: String(e.id), date: e.date, home: me.homeAway === "home", state: st.state ?? "pre", detail: st.shortDetail ?? st.detail ?? "",
      opp: { name: op.team?.displayName ?? op.team?.shortDisplayName ?? "TBD", abbr: op.team?.abbreviation ?? "", logo: op.team?.logos?.[0]?.href ?? op.team?.logo ?? "", rank: op.curatedRank?.current && op.curatedRank.current <= 25 ? op.curatedRank.current : null },
      score: ms != null && os != null && st.state !== "pre" ? `${ms}-${os}` : "", result: st.state === "post" ? (me.winner ? "W" : op.winner ? "L" : "T") : "",
      tv: [...new Set((c.broadcasts ?? []).map((b: any) => b.media?.shortName ?? b.names?.[0]).filter(Boolean))].join(", "),
      tickets: c.tickets?.[0]?.startingPrice ? { price: c.tickets[0].startingPrice, link: c.tickets[0].links?.[0]?.href ?? "" } : null,
      link: (e.links ?? []).find((l: any) => (l.rel ?? []).includes("summary"))?.href ?? "",
    };
  });
}
// One list per game id, in date order (games without a date yet go last).
export function mergeGames(...lists: any[][]) {
  const byId = new Map<string, any>();
  for (const l of lists) for (const g of l) byId.set(g.id, g);
  const t = (g: any) => { const x = Date.parse(g.date); return Number.isFinite(x) ? x : Infinity; };
  return [...byId.values()].sort((a, b) => t(a) - t(b));
}
// ESPN's "standingSummary" can be wrong (it called the 2nd-seeded Vikings "1st in National Football Conference"),
// so pro teams get their place from the standings: order within the division, and their conference/league seed.
const ord = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const shortConf = (n: string) => n.replace("National Football Conference", "NFC").replace("American Football Conference", "AFC")
  .replace("American League", "AL").replace("National League", "NL").replace(/^(Eastern|Western) Conference$/, (_m, w) => `${w.slice(0, 4)}ern Conference`);
export function standingFrom(data: any, league: string, id: string): { standing: string; conference: string } | null {
  for (const conf of data?.children ?? []) for (const div of conf?.children ?? []) {
    const entries = div?.standings?.entries ?? [];
    const i = entries.findIndex((e: any) => String(e?.team?.id) === id);
    if (i < 0) continue;
    const stat = (t: string) => (entries[i].stats ?? []).find((x: any) => x.type === t);
    let divName = String(div.name || "");
    if (league === "mlb") divName = divName.replace("American League", "AL").replace("National League", "NL");
    else if (league !== "nfl") divName = divName.replace(/ Division$/, "");
    const seed = Number(stat("playoffseed")?.value ?? stat("playoffseed")?.displayValue);
    const confName = shortConf(String(conf.name || ""));
    // Playoff spots per conference/league: inside them it's a "seed", outside just a place.
    const spots: Record<string, number> = { nfl: 7, nba: 10, nhl: 8, mlb: 6 };
    const conference = !Number.isFinite(seed) || seed <= 0 ? "" : seed <= (spots[league] ?? 0) ? `#${seed} seed in ${confName}` : `${ord(seed)} in ${confName}`;
    return { standing: `${ord(i + 1)} in ${divName}`, conference };
  }
  return null;
}
const PRO = new Set(["nfl", "nba", "nhl", "mlb"]);

async function teamPage(league: string, id: string) {
  const path = PATHS[league];
  const [info, roster, sched, news, standings] = await Promise.all([
    espn(`${SITE}/${path}/teams/${id}`),
    espn(`${SITE}/${path}/teams/${id}/roster`).catch(() => null),
    espn(`${SITE}/${path}/teams/${id}/schedule`).catch(() => null),
    espn(`${SITE}/${path}/news?limit=50`).catch(() => null),
    PRO.has(league) ? espn(`https://site.api.espn.com/apis/v2/sports/${path}/standings?level=3`).catch(() => null) : Promise.resolve(null),
  ]);
  const place = standings ? standingFrom(standings, league, id) : null;
  const t = info?.team ?? {};
  const groups: { name: string; players: any[] }[] = [];
  const injuries: any[] = [];
  const label = (g: string) => ({ offense: "Offense", defense: "Defense", specialTeam: "Special teams", injuredReserveOrOut: "Injured reserve / out", suspended: "Suspended", practiceSquad: "Practice squad" } as any)[g] ?? g;
  const raw = roster?.athletes ?? [];
  const lists = raw.length && raw[0]?.items ? raw.map((g: any) => ({ name: label(String(g.position ?? "Players")), items: g.items ?? [] })) : [{ name: "Players", items: raw }];
  for (const g of lists) {
    const players = g.items.map((a: any) => {
      const inj = (a.injuries ?? [])[0];
      const p = { id: String(a.id ?? ""), name: a.displayName ?? a.fullName ?? "?", pos: a.position?.abbreviation ?? "", jersey: a.jersey ?? "", age: a.age ?? null,
        status: inj?.status ?? "", headshot: a.headshot?.href ?? "" };
      if (inj?.status) injuries.push({ id: p.id, name: p.name, pos: p.pos, status: inj.status, date: inj.date ?? "" });
      return p;
    });
    if (players.length) groups.push({ name: g.name, players });
  }
  // In the playoffs ESPN's schedule lists only playoff games: add the regular season so "Past games" is the whole season.
  let reg: any = null;
  if (sched && Number(sched?.season?.type ?? sched?.requestedSeason?.type) === 3)
    reg = await espn(`${SITE}/${path}/teams/${id}/schedule?seasontype=2`).catch(() => null);
  const games = mergeGames(reg ? schedGames(reg, id) : [], sched ? schedGames(sched, id) : []);
  const now = Date.now();
  const mineNews = (news?.articles ?? []).filter((a: any) => (a.categories ?? []).some((c: any) => c.type === "team" && String(c.teamId ?? c.team?.id ?? "") === id))
    .slice(0, 8).map((a: any) => ({ headline: a.headline, description: a.description ?? "", published: a.published, link: a.links?.web?.href ?? "", image: a.images?.[0]?.url ?? "" }));
  const order: Record<string, number> = { "Out": 0, "Injured Reserve": 1, "Doubtful": 2, "Questionable": 3, "Day-To-Day": 4 };
  injuries.sort((a, b) => (order[a.status] ?? 5) - (order[b.status] ?? 5) || a.name.localeCompare(b.name));
  return {
    league, team: {
      id: String(t.id ?? id), name: t.displayName ?? "", short: t.shortDisplayName ?? "", abbr: t.abbreviation ?? "", logo: t.logos?.[0]?.href ?? "",
      color: t.color ? `#${t.color}` : "", record: t.record?.items?.[0]?.summary ?? "",
      standing: place?.standing ?? (PRO.has(league) ? "" : t.standingSummary ?? ""), conference: place?.conference ?? "",
      coach: roster?.coach?.[0] ? `${roster.coach[0].firstName ?? ""} ${roster.coach[0].lastName ?? ""}`.trim() : "",
      link: (t.links ?? []).find((l: any) => (l.rel ?? []).includes("clubhouse"))?.href ?? "",
    },
    // Whole season: the app shows 6 of each and a "Show all" button.
    recent: games.filter((g: any) => g.state === "post").reverse(),
    upcoming: games.filter((g: any) => g.state !== "post" && (!g.date || Date.parse(g.date) > now - 6 * 3600e3)),
    injuries, roster: groups, news: mineNews,
  };
}

// ---- Next season: ?league=mlb&opening=1 -> the next regular season's first day (from ESPN's season calendar).
const CORE: Record<string, string> = { nfl: "football/leagues/nfl", nba: "basketball/leagues/nba", wnba: "basketball/leagues/wnba", nhl: "hockey/leagues/nhl",
  mlb: "baseball/leagues/mlb", cfb: "football/leagues/college-football", cbb: "basketball/leagues/mens-college-basketball",
  chk: "hockey/leagues/mens-college-hockey" };
async function nextSeason(league: string) {
  const now = Date.now(), y = new Date().getUTCFullYear();
  for (const year of [y, y + 1, y + 2]) {
    try {
      const t = await espn(`https://sports.core.api.espn.com/v2/sports/${CORE[league]}/seasons/${year}/types/2`);
      const start = Date.parse(t?.startDate);
      // Season dates are midnight Pacific time: read the calendar date in that time zone.
      if (Number.isFinite(start) && start > now)
        return { league, year, start: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(start)) };
    } catch { /* try the next year */ }
  }
  return { league, year: null, start: null };
}

// ---- My Teams helpers -----------------------------------------------------------------------------
// ?league=nhl&stars=30 -> up to 3 of a team's leading players this season, for one-tap follows:
// the leader of each of ESPN's stat categories in turn (goals, assists, points...), no repeats.
async function currentYear(league: string): Promise<number> {
  try {
    const sb = await espn(`https://site.api.espn.com/apis/site/v2/sports/${PATHS[league]}/scoreboard?limit=1`);
    return +(sb?.season?.year || sb?.leagues?.[0]?.season?.year) || new Date().getUTCFullYear();
  } catch { return new Date().getUTCFullYear(); }
}
async function teamStars(league: string, teamId: string) {
  const y = await currentYear(league);
  for (const year of [y, y - 1]) {          // before a season starts, last season's leaders
    let data: any = null;
    try { data = await espn(`https://sports.core.api.espn.com/v2/sports/${CORE[league]}/seasons/${year}/types/2/teams/${teamId}/leaders`); } catch { continue; }
    const cats = (data?.categories ?? []).filter((c: any) => (c.leaders ?? []).length && !/\+\/-|plusMinus/i.test(`${c.abbreviation} ${c.name}`));
    const picked: { id: string; ref: string; stat: string }[] = [];
    for (let rank = 0; rank < 3 && picked.length < 3; rank++)
      for (const c of cats) {
        const l = c.leaders[rank]; const ref = String(l?.athlete?.$ref || ""); const id = (/athletes\/(\d+)/.exec(ref) || [])[1];
        // NFL leaders read "118/178, 1276 YDS, 5 TD...": keep just the number for the category.
        const dv = String(l?.displayValue ?? ""), num = dv.includes(",") && Number.isFinite(+l?.value) ? Math.round(+l.value).toLocaleString("en-US") : dv;
        if (id && !picked.some(p => p.id === id)) picked.push({ id, ref, stat: `${num} ${String(c.shortDisplayName || "").length <= 6 && c.shortDisplayName ? c.shortDisplayName : c.abbreviation || ""}`.trim() });
        if (picked.length >= 3) break;
      }
    if (!picked.length) continue;
    const stars = await Promise.all(picked.map(async p => {
      try {
        const a = await espn(p.ref.replace(/^http:/, "https:"));
        return { id: p.id, name: a.displayName || a.fullName || "", pos: a.position?.abbreviation || "", jersey: a.jersey || "", stat: p.stat };
      } catch { return null; }
    }));
    return { league, team: teamId, year, stars: stars.filter((x: any) => x && x.name) };
  }
  return { league, team: teamId, stars: [] };
}

// ?league=nhl&players=3942335,4565233 -> for followed players: injury status and last game's line.
// (ESPN's player overview is ~500 KB; the phone only gets a few lines.)
const LINE_PICK: Record<string, string[]> = {
  nhl: ["G", "A", "SV", "GA"], chk: ["G", "A", "SV", "GA"],
  nba: ["PTS", "REB", "AST"], wnba: ["PTS", "REB", "AST"], cbb: ["PTS", "REB", "AST"],
  nfl: ["YDS", "TD", "REC", "CAR", "INT", "TOT", "SACK"], cfb: ["YDS", "TD", "REC", "CAR", "INT", "TOT", "SACK"],
  mlb: ["H", "AB", "HR", "RBI", "IP", "K", "ER"],
};
async function playerLine(league: string, id: string) {
  const base = `https://site.web.api.espn.com/apis/common/v3/sports/${PATHS[league]}/athletes/${id}`;
  const [bio, ov] = await Promise.all([espn(base).catch(() => ({})), espn(`${base}/overview`).catch(() => ({}))]);
  const a = (bio as any).athlete || {}, inj = (a.injuries ?? [])[0];
  const gl = (ov as any).gameLog || {}, st = (gl.statistics ?? [])[0] || {}, labels: string[] = st.labels ?? [];
  const ev = (st.events ?? [])[0], info = ev ? (gl.events ?? {})[ev.eventId] || {} : null;
  let last = null;
  if (ev && info) {
    const val = (l: string) => labels.includes(l) ? String((ev.stats ?? [])[labels.indexOf(l)] ?? "") : "";
    let line: string;
    if (league === "mlb" && val("AB") && !val("IP")) {         // hitters: "2-for-4 · 1 HR · 3 RBI"
      line = [`${val("H") || 0}-for-${val("AB")}`, ...["HR", "RBI"].filter(l => +val(l) > 0).map(l => `${val(l)} ${l}`)].join(" · ");
    } else {
      line = (LINE_PICK[league] ?? labels.slice(0, 3)).filter(l => labels.includes(l))
        .map(l => ({ l, v: val(l) })).filter(x => x.v !== "" && x.v !== "0" && x.v !== "0.0").slice(0, 3).map(b => `${b.v} ${b.l}`).join(" · ");
    }
    last = { date: info.gameDate || "", vs: `${info.atVs || "vs"} ${info.opponent?.abbreviation || ""}`.trim(), result: info.gameResult || "",
             line, game: String(ev.eventId || "") };
  }
  return { id, name: a.displayName || "", jersey: a.jersey || "", color: a.team?.color || "", team: a.team?.displayName || "", team_id: String(a.team?.id || ""),
           injury: inj?.status || "", last };
}

const json = (body: string, status = 200) =>
  new Response(body, { status, headers: { ...CORS, "Content-Type": "application/json", ...(status === 200 ? { "Cache-Control": "public, max-age=21600" } : {}) } });   // 6 hours

// Team pages change during the day (injuries, scores): cache 10 minutes, not a day.
const teamJson = (body: string) => new Response(body, { headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "public, max-age=600" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const params = new URL(req.url).searchParams;
  const league = params.get("league") || "";
  const path = PATHS[league];
  if (!path) return json(JSON.stringify({ error: "unknown league" }), 400);
  if (params.get("opening") && CORE[league]) {
    const ck = `opening:${league}`, h = cache.get(ck);
    if (h && Date.now() - h.at < 12 * 3600e3) return json(h.body);
    const body = JSON.stringify(await nextSeason(league));
    cache.set(ck, { at: Date.now(), body });
    return json(body);
  }
  const starsFor = params.get("stars") || "";
  if (starsFor) {
    if (!/^\d{1,10}$/.test(starsFor) || !CORE[league]) return json(JSON.stringify({ error: "bad team" }), 400);
    const ck = `stars:${league}:${starsFor}`, h = cache.get(ck);
    if (h && Date.now() - h.at < 6 * 3600e3) return json(h.body);
    const body = JSON.stringify(await teamStars(league, starsFor));
    cache.set(ck, { at: Date.now(), body });
    return json(body);
  }
  const playerIds = (params.get("players") || "").split(",").filter(x => /^\d{1,12}$/.test(x)).slice(0, 12);
  if (playerIds.length) {
    if (!CORE[league]) return json(JSON.stringify({ error: "bad league" }), 400);
    const players = await Promise.all(playerIds.map(async id => {
      const ck = `pl:${league}:${id}`, h = cache.get(ck);
      if (h && Date.now() - h.at < 10 * 60e3) return JSON.parse(h.body);
      try { const p = await playerLine(league, id); cache.set(ck, { at: Date.now(), body: JSON.stringify(p) }); return p; }
      catch { return { id, injury: "", last: null }; }
    }));
    return teamJson(JSON.stringify({ league, players }));
  }
  const teamId = params.get("team") || "";
  if (teamId) {
    if (!/^\d{1,10}$/.test(teamId) || ["pga", "f1", "nascar", "ufc"].includes(league)) return json(JSON.stringify({ error: "bad team" }), 400);
    const ck = `team:${league}:${teamId}`, h = cache.get(ck);
    if (h && Date.now() - h.at < 10 * 60e3) return teamJson(h.body);
    try {
      const body = JSON.stringify(await teamPage(league, teamId));
      cache.set(ck, { at: Date.now(), body });
      return teamJson(body);
    } catch (e) { return json(JSON.stringify({ error: String(e) }), 502); }
  }

  const hit = cache.get(league);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return json(hit.body);
  try {
    if (["pga", "f1", "nascar", "ufc"].includes(league)) {
      const { list, featured } = await athletes(league);
      const teams = list.sort((a, b) => a.name.localeCompare(b.name));
      const body = JSON.stringify({ league, teams, featured, conferences: [], people: true });
      if (teams.length) cache.set(league, { at: Date.now(), body });
      return json(body);
    }
    const [data, confs] = await Promise.all([
      espn(`https://site.api.espn.com/apis/site/v2/sports/${path}/teams?limit=1000`).catch(() => null),
      DIVISIONS.has(league) ? divisions(league) : conferences(league),
    ]);
    const college = !!CONF_GROUPS[league];
    const grouped = college || DIVISIONS.has(league);
    const fromTeams = (data?.sports?.[0]?.leagues?.[0]?.teams || []).map((x: any) => x.team || x).filter((t: any) => t && t.displayName);
    // College: every Division I team, from the conference standings (plus anything only in the team list).
    const byId = new Map<string, any>();
    for (const t of fromTeams) byId.set(String(t.id), t);
    if (college) for (const [id, c] of confs) if (!byId.has(id) && c.team?.displayName) byId.set(id, c.team);
    const teams = [...byId.values()]
      .map((t: any) => ({
        id: String(t.id), name: t.displayName, abbr: t.abbreviation || "", nick: t.name || "", short: t.shortDisplayName || "",
        location: t.location || "", logo: t.logos?.[0]?.href || "",
        ...(grouped ? { conf: confs.get(String(t.id))?.conf || "" } : {}),
      }))
      // College: only Division I teams (the ones with a conference), unless conferences couldn't be loaded.
      .filter((t: any) => !college || !confs.size || t.conf);
    const confList = grouped
      ? [...new Set(teams.map((t: any) => t.conf).filter(Boolean))].sort((a: any, b: any) => {
          const ra = MAJOR.indexOf(a), rb = MAJOR.indexOf(b);
          const fa = a.startsWith("FCS"), fb = b.startsWith("FCS");
          if (ra !== rb) return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb);
          if (fa !== fb) return fa ? 1 : -1;
          return a.localeCompare(b);
        })
      : [];
    const body = JSON.stringify({ league, teams, conferences: confList });
    if (teams.length) cache.set(league, { at: Date.now(), body });
    return json(body);
  } catch (e) {
    return json(JSON.stringify({ error: String(e) }), 502);
  }
});
