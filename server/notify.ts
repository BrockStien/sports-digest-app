// Sports Digest game watcher (Supabase Edge Function "notify").
// Runs every minute (see 3-schedule.sql). In Supabase, create a function named "notify" and paste this whole file in. Checks ESPN for your users' favorite teams and sends
// phone notifications: starting soon, score updates, finals, big plays, close finishes, a morning
// summary, and optional extras: highlight clips, player milestones, comebacks/overtime/upsets,
// period scores, team news, schedule changes, standings, ticket price drops, and golf/racing/UFC.
// Each person picks which ones they want in the app's My Teams screen.
//
// Secrets it needs (Supabase → Edge Functions → Secrets):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT  (from the setup guide)
//   CRON_SECRET  any long random text; the schedule sends it so strangers can't trigger alerts
//   APP_URL      your app's address, opened when someone taps a notification
// SUPABASE_URL and the service key are provided by Supabase automatically.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

// ============================================================ ESPN
const ESPN = "https://site.api.espn.com/apis/site/v2/sports";
// ESPN turns away requests that don't look like they come from a browser.
const ESPN_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
// Extra ESPN groups to check for favorites' games (81 = FCS college football, e.g. South Dakota State).
export const EXTRA_GROUPS: Record<string, string[]> = { cfb: ["81"] };
export const LEAGUES: Record<string, { path: string; params?: Record<string, string>; name: string; emoji: string }> = {
  nfl: { path: "football/nfl", name: "NFL", emoji: "🏈" },
  nba: { path: "basketball/nba", name: "NBA", emoji: "🏀" },
  nhl: { path: "hockey/nhl", name: "NHL", emoji: "🏒" },
  mlb: { path: "baseball/mlb", name: "MLB", emoji: "⚾" },
  cfb: { path: "football/college-football", params: { groups: "80", limit: "300" }, name: "College Football", emoji: "🏈" },
  cbb: { path: "basketball/mens-college-basketball", params: { groups: "50", limit: "400" }, name: "College Basketball", emoji: "🏀" },
  chk: { path: "hockey/mens-college-hockey", params: { limit: "300" }, name: "College Hockey", emoji: "🏒" },
};

export type Team = { id: string; abbr: string; name: string; full: string; score: number; rank?: number | null; hits?: number | null };
export type Game = {
  key: string; league: string; id: string; state: "pre" | "in" | "post"; detail: string; statusName?: string;
  period: number; clock: string; start: number; tbd: boolean; postponed: boolean;
  home: Team; away: Team; tv: string; link: string; plays?: Play[]; summary?: any;
  src?: "nhl" | "mlb";   // set when the game came from a league's own feed because ESPN failed
  note?: string;          // ESPN's label for the game, e.g. "Super Bowl LX", "Stanley Cup Final - Game 6", "SEC Championship"
  seriesDone?: boolean;   // playoff series: ESPN says it's over ("CAR wins series 4-2")
};
export type Play = { id: string; text: string; type: string; yards: number; team: string; strength?: string };

const num = (v: unknown) => {
  if (v && typeof v === "object") v = (v as { value?: unknown; displayValue?: unknown }).value ?? (v as { displayValue?: unknown }).displayValue;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function parseScoreboard(json: any, league: string): Game[] {
  const out: Game[] = [];
  for (const e of json?.events ?? []) {
    const comp = (e.competitions ?? [])[0] ?? {};
    const cs = comp.competitors ?? [];
    const side = (c: any): Team => ({
      id: String(c?.team?.id ?? ""), abbr: c?.team?.abbreviation ?? "?",
      name: c?.team?.shortDisplayName ?? c?.team?.displayName ?? "?",
      full: c?.team?.displayName ?? c?.team?.shortDisplayName ?? "?", score: num(c?.score),
      rank: c?.curatedRank?.current && c.curatedRank.current <= 25 ? Number(c.curatedRank.current) : null,
      hits: c?.hits != null ? num(c.hits) : null,
    });
    const home = side(cs.find((c: any) => c.homeAway === "home") ?? cs[0]);
    const away = side(cs.find((c: any) => c.homeAway === "away") ?? cs[1]);
    const st = (e.status ?? comp.status ?? {});
    const type = st.type ?? {};
    const tv = [...new Set((comp.broadcasts ?? []).flatMap((b: any) => b.names ?? []))].join(", ");
    out.push({
      key: `${league}:${e.id}`, league, id: String(e.id), state: type.state ?? "pre", statusName: type.name ?? "",
      detail: type.shortDetail ?? type.detail ?? "", period: num(st.period), clock: String(st.displayClock ?? ""),
      start: Date.parse(e.date), tbd: comp.timeValid === false,
      postponed: ["STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_SUSPENDED"].includes(type.name),
      home, away, tv,
      link: ((e.links ?? []).find((l: any) => (l.rel ?? []).includes("summary")) ?? {}).href ?? "",
      note: String(((comp.notes ?? [])[0] ?? {}).headline ?? ""), seriesDone: comp.series?.completed === true,
    });
  }
  return out;
}

// ============================================================ backup feeds (when ESPN fails)
// The NHL and MLB publish their own free scoreboards. If ESPN's scoreboard won't load, the Wild/Twins
// (and every other NHL/MLB game) come from there instead, so score and final alerts keep working.
// Games are matched to the last good ESPN copy (saved every 10 minutes) by team, so they keep ESPN's
// ids and names and alerts carry on as if nothing happened.
export const BACKUP: Record<string, string> = { nhl: "NHL.com", mlb: "MLB.com" };
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const norm = (s: string) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
// ESPN-style "11/7 - 7:00 PM EST" for games that haven't started.
const preDetail = (ms: number) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `${p.month}/${p.day} - ${p.hour}:${p.minute} ${p.dayPeriod} ${p.timeZoneName}`;
};
type BackupTeam = { nick: string; full: string; abbr: string; score: number; hits?: number | null };
type BackupGame = { id: string; start: number; state: Game["state"]; statusName: string; detail: string; period: number; clock: string; postponed: boolean; tv: string; home: BackupTeam; away: BackupTeam };

// api-web.nhle.com/v1/score/YYYY-MM-DD (+ /v1/schedule for full team names when there's no ESPN copy)
export function parseNhl(score: any, schedule?: any): BackupGame[] {
  const places = new Map<string, string>();
  for (const day of schedule?.gameWeek ?? []) for (const g of day.games ?? []) for (const t of [g.homeTeam, g.awayTeam])
    if (t?.abbrev && t.placeName?.default) places.set(t.abbrev, `${t.placeName.default} ${t.commonName?.default ?? ""}`.trim());
  return (score?.games ?? []).map((g: any): BackupGame => {
    const pd = g.periodDescriptor ?? {}, n = Number(pd.number ?? g.period ?? 0), type = pd.periodType ?? "REG";
    const pname = type === "SO" ? "SO" : type === "OT" ? (n > 4 ? `${n - 3}OT` : "OT") : ordinal(n);
    const live = g.gameState === "LIVE" || g.gameState === "CRIT";
    const done = g.gameState === "OFF" || g.gameState === "FINAL";
    const brk = live && (g.clock?.inIntermission || (g.clock && !g.clock.running && Number(g.clock.secondsRemaining) === 0 && type !== "SO"));
    const last = g.gameOutcome?.lastPeriodType;
    const team = (t: any): BackupTeam => ({ nick: t?.name?.default ?? t?.commonName?.default ?? "?", abbr: t?.abbrev ?? "?", score: Number(t?.score ?? 0),
      full: places.get(t?.abbrev) ?? t?.name?.default ?? "?" });
    return {
      id: String(g.id), start: Date.parse(g.startTimeUTC), period: n,
      state: live ? "in" : done ? "post" : "pre",
      statusName: done ? "STATUS_FINAL" : brk ? "STATUS_END_PERIOD" : live ? "STATUS_IN_PROGRESS" : "STATUS_SCHEDULED",
      detail: done ? (last === "OT" || last === "SO" ? `Final/${last}` : "Final") : brk ? `End of ${pname}` : live ? (type === "SO" ? "Shootout" : `${g.clock?.timeRemaining ?? ""} - ${pname}`) : preDetail(Date.parse(g.startTimeUTC)),
      clock: live ? String(g.clock?.timeRemaining ?? "") : "",
      postponed: ["PPD", "CNCL", "SUSP"].includes(g.gameScheduleState),
      tv: [...new Set((g.tvBroadcasts ?? []).filter((b: any) => b.countryCode === "US").map((b: any) => b.network))].join(", "),
      home: team(g.homeTeam), away: team(g.awayTeam),
    };
  });
}

// statsapi.mlb.com/api/v1/schedule?sportId=1&date=YYYY-MM-DD&hydrate=linescore,team
export function parseMlb(json: any): BackupGame[] {
  const out: BackupGame[] = [];
  for (const day of json?.dates ?? []) for (const g of day.games ?? []) {
    const st = g.status ?? {}, ls = g.linescore ?? {};
    const inning = Number(ls.currentInning ?? 0);
    const postponed = /postponed|cancel|suspended/i.test(st.detailedState ?? "");
    const state: Game["state"] = postponed ? "post" : st.abstractGameState === "Live" ? "in" : st.abstractGameState === "Final" ? "post" : "pre";
    const half = ({ Top: "Top", Bottom: "Bot", Middle: "Mid", End: "End" } as any)[ls.inningState] ?? "";
    const team = (side: "home" | "away"): BackupTeam => {
      const t = g.teams?.[side] ?? {};
      return { nick: t.team?.teamName ?? t.team?.clubName ?? t.team?.name ?? "?", full: t.team?.name ?? "?", abbr: t.team?.abbreviation ?? "?",
        score: Number(t.score ?? ls.teams?.[side]?.runs ?? 0), hits: ls.teams?.[side]?.hits != null ? Number(ls.teams[side].hits) : null };
    };
    out.push({
      id: String(g.gamePk), start: Date.parse(g.gameDate), period: inning, clock: "", postponed, tv: "",
      state, statusName: state === "post" ? "STATUS_FINAL" : state === "in" ? "STATUS_IN_PROGRESS" : "STATUS_SCHEDULED",
      detail: postponed ? String(st.detailedState) : state === "post" ? (inning > 9 ? `Final/${inning}` : "Final")
        : state === "in" ? (/delay/i.test(st.detailedState ?? "") ? `${st.detailedState} · ${half} ${ordinal(inning)}` : `${half} ${ordinal(inning)}`.trim()) : preDetail(Date.parse(g.gameDate)),
      home: team("home"), away: team("away"),
    });
  }
  return out;
}

// Turn backup games into regular games, reusing the saved ESPN copy (same keys, names, links) when teams match.
export function mergeBackup(league: string, games: BackupGame[], espnCopy: Game[]): Game[] {
  const same = (e: Team, b: BackupTeam) => norm(e.full) === norm(b.full) || norm(e.name) === norm(b.nick) || norm(e.full).endsWith(norm(b.nick)) || (e.abbr && e.abbr === b.abbr);
  return games.map(b => {
    const e = espnCopy.find(x => same(x.home, b.home) && same(x.away, b.away) && Math.abs((x.start || 0) - b.start) < 12 * 3600e3);
    const side = (et: Team | undefined, bt: BackupTeam): Team => et ? { ...et, score: bt.score, hits: bt.hits ?? null }
      : { id: `${league}-${bt.abbr}`, abbr: bt.abbr, name: bt.nick, full: bt.full, score: bt.score, rank: null, hits: bt.hits ?? null };
    return {
      key: e?.key ?? `${league}:${BACKUP[league]}-${b.id}`, league, id: e?.id ?? b.id, src: league as "nhl" | "mlb",
      state: b.state, statusName: b.statusName, detail: b.detail, period: b.period, clock: b.clock, start: b.start, tbd: false,
      postponed: b.postponed, home: side(e?.home, b.home), away: side(e?.away, b.away), tv: e?.tv || b.tv, link: e?.link ?? "",
    };
  });
}

export async function backupBoard(d: Deps, league: string, ymd: string, espnCopy: Game[]): Promise<Game[]> {
  const date = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
  if (league === "nhl") {
    const score = await d.fetchJSON(`https://api-web.nhle.com/v1/score/${date}`);
    const schedule = espnCopy.length ? undefined : await d.fetchJSON(`https://api-web.nhle.com/v1/schedule/${date}`).catch(() => undefined);
    return mergeBackup(league, parseNhl(score, schedule), espnCopy);
  }
  if (league === "mlb") return mergeBackup(league, parseMlb(await d.fetchJSON(`https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=${date}&hydrate=linescore,team`)), espnCopy);
  throw new Error("no backup feed for " + league);
}

// Plays from a game summary (football drives, baseball/basketball play lists).
export function parsePlays(summary: any): Play[] {
  const raw: any[] = [];
  const d = summary?.drives;
  for (const dr of [...(d?.previous ?? []), ...(d?.current ? [d.current] : [])]) raw.push(...(dr.plays ?? []));
  raw.push(...(summary?.plays ?? []));
  const seen = new Set<string>();
  return raw.filter(p => p && p.id && !seen.has(String(p.id)) && seen.add(String(p.id))).map(p => ({
    id: String(p.id), text: String(p.text ?? ""), type: String(p.type?.text ?? p.type?.type ?? ""),
    yards: num(p.statYardage), team: String(p.team?.id ?? p.start?.team?.id ?? ""), strength: String(p.strength?.text ?? ""),
  }));
}

// ============================================================ who follows what
export type User = {
  id: string; name: string; timezone: string; leagues: string[]; favs: Set<string>;
  notify_start: boolean; notify_final: boolean; notify_scores: boolean; notify_big_plays: boolean;
  notify_digest: boolean; notify_start_minutes: number; notify_digest_hour: number;
  notify_highlights?: boolean; notify_milestones?: boolean; notify_drama?: boolean; notify_periods?: boolean;
  notify_news?: boolean; notify_schedule?: boolean; notify_standings?: boolean; notify_tickets?: boolean;
  notify_ticket_price?: number; notify_events?: boolean;
  players?: Player[];   // players followed (ESPN ids), on any team
};
export type Player = { league: string; id: string; name: string; team_id: string; team?: string };

// Quiet hours: [start, end) in the person's own time zone; start > end wraps past midnight (23 -> 7).
export function isQuiet(q: { tz: string; start: number; end: number } | undefined, now: number): boolean {
  if (!q || q.start === q.end) return false;
  const h = localParts(q.tz || "America/Chicago", now).hour;
  return q.start < q.end ? h >= q.start && h < q.end : h >= q.start || h < q.end;
}
// During quiet hours only finals, the morning summary and perfect-week news come through.
export const QUIET_OK = new Set(["final", "digest", "title"]);

export function follows(u: User, g: Game): boolean {
  if (!u.leagues.includes(g.league)) return false;
  for (const t of [g.home, g.away]) for (const n of [t.full, t.name, t.abbr]) if (n && u.favs.has(n.toLowerCase())) return true;
  return false;
}
// Someone who follows a player in this game (by ESPN team id), even if they don't follow either team.
export function followsPlayerIn(u: User, g: Game): boolean {
  return (u.players ?? []).some(p => p.league === g.league && (p.team_id === g.home.id || p.team_id === g.away.id));
}
// The favorite side, for wording like "Wild win!".
export function favSide(u: User, g: Game): Team | null {
  for (const t of [g.home, g.away]) for (const n of [t.full, t.name, t.abbr]) if (n && u.favs.has(n.toLowerCase())) return t;
  return null;
}

// ============================================================ detecting events
export type GameState = {
  state?: string; hs?: number; as?: number; final?: boolean; close?: boolean;
  startSent?: string[]; seen?: string[]; baseline?: boolean;
  lo?: number; hi?: number; cbH?: boolean; cbA?: boolean; ot?: boolean; upset?: boolean; brk?: string; nohit?: boolean;
  vids?: string[]; ms?: string[]; bigN?: number;
  pl?: boolean;   // big-game check for followed players done (after the final)
  title?: boolean; // title alert sent
};
export type Alert = { pid?: string; who?: string; champ?: string;   // champ: the title winner's team id (only their fans get it)   // player alerts: ESPN player id / player name (milestones)
  result?: boolean;   // a golf, race or fight result: comes through during quiet hours like a final
 
  kind: "start" | "score" | "final" | "big" | "close" | "digest" | "highlight" | "milestone" | "drama" | "period"
      | "news" | "schedule" | "standings" | "tickets" | "event" | "player" | "title";
  game: Game | null; title: string; body: string; tag: string; topic?: string; onlyUser?: string; url?: string;
};

const score = (g: Game) => `${g.away.name} ${g.away.score}, ${g.home.name} ${g.home.score}`;
const clockSeconds = (c: string) => {
  const m = c.match(/^(\d+):(\d{2})/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const s = Number(c);
  return Number.isFinite(s) ? s : 9999;
};

// "Close finish": tight game late. Returns true once per game.
export function isCloseFinish(g: Game): boolean {
  if (g.state !== "in") return false;
  const margin = Math.abs(g.home.score - g.away.score);
  const secs = clockSeconds(g.clock);
  switch (g.league) {
    case "nfl": case "cfb": return g.period >= 4 && secs <= 300 && margin <= 8;
    case "nba": return g.period >= 4 && secs <= 120 && margin <= 5;
    case "cbb": return g.period >= 2 && secs <= 120 && margin <= 5;
    case "nhl": case "chk": return g.period >= 3 && secs <= 300 && margin <= 1;
    case "mlb": return g.period >= 9 && margin <= 1;
  }
  return false;
}

export function isBigPlay(league: string, p: Play): boolean {
  const t = `${p.type} ${p.text}`.toLowerCase();
  if (league === "nfl" || league === "cfb") {
    if (/intercept/.test(t)) return true;
    if (/fumble recovery \(opponent\)|fumble return|fumbled.*recovered by .*(?:and returned|for a touchdown)/.test(t)) return true;
    if (p.yards >= 40 && !/punt|kickoff|field goal|penalty|timeout|end of/.test(t)) return true;
    return false;
  }
  if (league === "mlb") return /home run|homered|homers|grand slam/.test(t);
  // Basketball: alley-oop dunks. Hockey: short-handed, penalty-shot and empty-net goals.
  if (league === "nba" || league === "cbb") return /alley oop dunk/.test(t);
  if (league === "nhl") return /goal/.test(p.type.toLowerCase()) && (/short.?handed/i.test(p.strength ?? "") || /penalty shot|empty net/.test(t));
  return false;
}

// Regulation length (periods/innings) and the deficit that counts as a comeback, by sport.
// Pro teams go by nickname ("beat the Blues"); college teams by school ("beat Northern Michigan").
const theTeam = (league: string) => ["cfb", "cbb", "chk"].includes(league) ? "" : "the ";
const REGULATION: Record<string, number> = { nfl: 4, cfb: 4, nba: 4, cbb: 2, nhl: 3, chk: 3, mlb: 9 };
const COMEBACK: Record<string, number> = { nfl: 10, cfb: 10, nba: 12, cbb: 10, nhl: 2, chk: 2, mlb: 3 };
const MAX_DUNKS = 4;   // basketball big-play alerts per game

// Compare a game with what we saw last time. Returns alerts (for everyone who follows it) and new state.
export function gameEvents(g: Game, prev: GameState | undefined): { alerts: Alert[]; next: GameState } {
  const lg = LEAGUES[g.league];
  const alerts: Alert[] = [];
  const next: GameState = { ...(prev ?? {}), state: g.state, hs: g.home.score, as: g.away.score };
  const firstLook = !prev || !prev.state;

  if (g.postponed) return { alerts, next: { ...next, final: true } };

  // ---- Game drama: comebacks, overtime, upset alerts (optional).
  const diff = g.home.score - g.away.score;
  if (g.state === "in") {
    next.lo = Math.min(prev?.lo ?? diff, diff);
    next.hi = Math.max(prev?.hi ?? diff, diff);
    const T = COMEBACK[g.league];
    if (!firstLook && T) {
      if (diff > 0 && (prev!.lo ?? 0) <= -T && !prev!.cbH) {
        next.cbH = true;
        alerts.push({ kind: "drama", game: g, tag: `cb-${g.key}`, title: `🔄 Comeback! ${g.home.name} lead ${score(g)}`,
          body: `Down ${-(prev!.lo ?? 0)} earlier. ${g.detail}` });
      }
      if (diff < 0 && (prev!.hi ?? 0) >= T && !prev!.cbA) {
        next.cbA = true;
        alerts.push({ kind: "drama", game: g, tag: `cb-${g.key}`, title: `🔄 Comeback! ${g.away.name} lead ${score(g)}`,
          body: `Down ${prev!.hi} earlier. ${g.detail}` });
      }
    }
    const reg = REGULATION[g.league];
    if (reg && g.period > reg && !prev?.ot) {
      next.ot = true;
      if (!firstLook) alerts.push({ kind: "drama", game: g, tag: `ot-${g.key}`,
        title: `⏱️ ${g.league === "mlb" ? "Extra innings" : "Overtime"}: ${score(g)}`, body: `${g.detail}${g.tv ? ` · ${g.tv}` : ""}` });
    }
    // Upset alert: a ranked college team losing late to an unranked or lower-ranked team.
    const late = g.league === "cfb" ? g.period >= 4 : g.league === "cbb" ? g.period >= 2 && clockSeconds(g.clock) <= 600
      : g.league === "chk" ? g.period >= 3 && (g.period > 3 || clockSeconds(g.clock) <= 600) : false;
    if (late && !prev?.upset && !firstLook) {
      const [fav, dog] = diff < 0 ? [g.home, g.away] : diff > 0 ? [g.away, g.home] : [null, null];
      if (fav && dog && fav.rank && (!dog.rank || dog.rank > fav.rank)) {
        next.upset = true;
        alerts.push({ kind: "drama", game: g, tag: `upset-${g.key}`,
          title: `🚨 Upset alert: ${dog.rank ? "#" + dog.rank + " " : ""}${dog.name} lead #${fav.rank} ${fav.name}`,
          body: `${score(g)} · ${g.detail}${g.tv ? ` · ${g.tv}` : ""}` });
      }
    }
    // No-hitter watch (baseball, 6th inning on).
    if (g.league === "mlb" && g.period >= 6 && !prev?.nohit && !firstLook) {
      const side = g.away.hits === 0 ? g.away : g.home.hits === 0 ? g.home : null;
      if (side) {
        next.nohit = true;
        const pitching = side === g.away ? g.home : g.away;
        alerts.push({ kind: "milestone", game: g, tag: `nohit-${g.key}`,
          title: `⚾ No-hitter watch: ${pitching.name} haven't allowed a hit`, body: `${score(g)} · ${g.detail}` });
      }
    }
  }

  // ---- Score at each break (end of a quarter/period, halftime). Optional.
  if (g.statusName === "STATUS_END_PERIOD" || g.statusName === "STATUS_HALFTIME") {
    const k = `${g.period}:${g.statusName}`;
    if (prev?.brk !== k) {
      next.brk = k;
      if (!firstLook) alerts.push({ kind: "period", game: g, tag: `score-${g.key}`, title: `${lg.emoji} ${g.detail || "Break"}: ${score(g)}`, body: g.tv ? `Watch on ${g.tv}` : "" });
    }
  }

  // Score changes (only during the game, and not the first time we see it).
  if (g.state === "in" && !firstLook && (prev!.hs !== g.home.score || prev!.as !== g.away.score)) {
    const scorer = g.home.score > (prev!.hs ?? 0) ? g.home : g.away.score > (prev!.as ?? 0) ? g.away : null;
    alerts.push({
      kind: "score", game: g, tag: `score-${g.key}`, topic: `s${g.id}`.slice(0, 32),
      title: `${lg.emoji} ${score(g)}`,
      body: `${scorer ? `${scorer.name} score${scorer.name.endsWith("s") ? "" : "s"}! · ` : ""}${g.detail}`,
    });
  }

  // Close finish (once).
  if (isCloseFinish(g) && !prev?.close) {
    next.close = true;
    if (!firstLook) alerts.push({
      kind: "close", game: g, tag: `close-${g.key}`,
      title: `⏱️ Close finish: ${score(g)}`, body: `${g.detail}. Tune in${g.tv ? ` on ${g.tv}` : ""}!`,
    });
  }

  // Final (once). Skip games that were already over the first time we looked.
  if (g.state === "post" && !prev?.final) {
    next.final = true;
    if (!firstLook) {
      const w = g.home.score > g.away.score ? g.home : g.away.score > g.home.score ? g.away : null;
      const l = w === g.home ? g.away : g.home;
      alerts.push({
        kind: "final", game: g, tag: `final-${g.key}`,
        title: `${lg.emoji} Final: ${score(g)}`,
        body: w ? `${w.name} beat ${theTeam(g.league)}${l.name} ${Math.max(g.home.score, g.away.score)}–${Math.min(g.home.score, g.away.score)}.${/OT|SO|\//.test(g.detail) ? ` (${g.detail})` : ""}`
                  + (g.league === "mlb" && w === g.home && g.period >= 9 && (prev?.hs ?? 0) <= (prev?.as ?? 0) ? " Walk-off win! 🎉" : "")
                : g.home.score === g.away.score && g.home.score >= 0 ? `It ended in a ${g.home.score}–${g.away.score} tie${/OT/.test(g.detail) ? " after overtime" : ""}.` : `${g.detail || "Final"}.`,
      });
    }
  }

  // Won a title: one alert for the winner's fans, with a link to champions gear.
  if (g.state === "post" && !prev?.title && !firstLook) {
    const t = titleWon(g);
    if (t) {
      next.title = true;
      const w = g.home.score > g.away.score ? g.home : g.away, l = w === g.home ? g.away : g.home;
      alerts.push({ kind: "title", game: g, champ: w.id, tag: `title-${g.key}`, url: champGearUrl(g.league, w, t),
        title: `🏆 ${w.full} are ${t}!`,
        body: `${w.name} ${w.score}, ${l.name} ${l.score}${g.note ? ` (${g.note})` : ""}. Celebrate with official champions gear →` });
    }
  }

  // Big plays from the play-by-play (football, baseball). First look just records what's there.
  if (g.plays && g.state === "in") {
    const seen = new Set(prev?.seen ?? []);
    for (const p of g.plays) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      if (!firstLook && prev?.baseline && isBigPlay(g.league, p)) {
        if (g.league === "nba" || g.league === "cbb") { next.bigN = (next.bigN ?? 0) + 1; if (next.bigN > MAX_DUNKS) continue; }
        alerts.push({
          kind: "big", game: g, tag: `big-${g.key}-${p.id}`,
          title: `🔥 Big play · ${g.away.name} @ ${g.home.name}`,
          body: (p.text.length > 160 ? p.text.slice(0, 157) + "…" : p.text) + ` (${score(g)})`,
        });
      }
    }
    next.seen = [...seen].slice(-400);
    next.baseline = true;
  }
  return { alerts, next };
}

// ============================================================ highlights & player milestones (from the game summary)
// Box score -> [{name, team, group, stats{LABEL: number}}]
export function boxPlayers(summary: any) {
  const out: { id: string; name: string; team: string; teamId: string; group: string; s: Record<string, number> }[] = [];
  for (const tp of summary?.boxscore?.players ?? []) {
    for (const grp of tp.statistics ?? []) {
      const labels: string[] = grp.labels ?? [];
      for (const a of grp.athletes ?? []) {
        const s: Record<string, number> = {};
        labels.forEach((l, i) => { const v = parseFloat(String((a.stats ?? [])[i] ?? "")); if (Number.isFinite(v)) s[l] = v; });
        out.push({ id: String(a.athlete?.id ?? ""), name: a.athlete?.displayName ?? "?", team: tp.team?.displayName ?? "", teamId: String(tp.team?.id ?? ""), group: String(grp.name ?? ""), s });
      }
    }
  }
  return out;
}

// Big individual games: [{key, text}] (each announced once per game).
export function milestonesFor(league: string, summary: any): { key: string; text: string }[] {
  const out: { key: string; text: string }[] = [];
  const add = (who: string, kind: string, text: string) => out.push({ key: `${who}|${kind}`, text });
  for (const p of boxPlayers(summary)) {
    const s = p.s, n = p.name;
    if (league === "nba" || league === "cbb") {
      const pts = league === "nba" ? 40 : 30;
      if ((s.PTS ?? 0) >= pts) add(n, `pts${pts}`, `${n} has ${s.PTS} points`);
      const tens = ["PTS", "REB", "AST", "STL", "BLK"].filter(k => (s[k] ?? 0) >= 10);
      if (tens.length >= 3) add(n, "td", `${n} has a triple-double (${tens.map(k => `${s[k]} ${k.toLowerCase()}`).join(", ")})`);
    } else if (league === "nhl") {
      if ((s.G ?? 0) >= 3 && p.group !== "goalies") add(n, "hat", `🎩 Hat trick for ${n}!`);
    } else if (league === "nfl" || league === "cfb") {
      const big = league === "nfl" ? { pass: 300, rush: 150, rec: 150 } : { pass: 350, rush: 175, rec: 175 };
      if (p.group === "passing" && (s.YDS ?? 0) >= big.pass) add(n, "pass", `${n} has ${s.YDS} passing yards`);
      if (p.group === "passing" && (s.TD ?? 0) >= 4) add(n, "ptd", `${n} has ${s.TD} touchdown passes`);
      if (p.group === "rushing" && (s.YDS ?? 0) >= big.rush) add(n, "rush", `${n} has ${s.YDS} rushing yards`);
      if (p.group === "receiving" && (s.YDS ?? 0) >= big.rec) add(n, "rec", `${n} has ${s.YDS} receiving yards`);
    } else if (league === "mlb") {
      // ESPN leaves baseball's batting / pitching groups unnamed: pitching rows have IP, batting rows have AB.
      if ((s.K ?? 0) >= 10 && "IP" in s) add(n, "k", `${n} has ${s.K} strikeouts`);
      if ((s.HR ?? 0) >= 2 && "AB" in s) add(n, "hr", `${n} has homered ${s.HR} times`);
    }
  }
  return out;
}

// ---- Titles. ESPN labels the deciding games: "Super Bowl LX", "Stanley Cup Final - Game 6" (with the series marked
// over), "NBA Finals", "World Series", "College Football Playoff National Championship", "FCS Championship",
// "SEC Championship" (college football conference title games), "Mountain West Championship - Final" (college
// basketball conference tournaments). Semifinals and earlier rounds have their own labels and don't count.
export function titleWon(g: Game): string | null {
  const n = (g.note ?? "").trim();
  if (g.state !== "post" || !n || g.home.score === g.away.score) return null;
  if (/semifinal|quarterfinal|first round|second round|round of|regional|sweet|elite|wild card|divisional/i.test(n)) return null;
  if (g.league === "nfl") return /^Super Bowl\b/i.test(n) ? "Super Bowl champions" : null;
  const series: Record<string, [RegExp, string]> = { nhl: [/^Stanley Cup Final\b/i, "Stanley Cup champions"], nba: [/^NBA Finals\b/i, "NBA champions"],
    wnba: [/^WNBA Finals\b/i, "WNBA champions"], mlb: [/^World Series\b/i, "World Series champions"] };
  if (series[g.league]) return series[g.league][0].test(n) && g.seriesDone ? series[g.league][1] : null;
  if (/National Championship/i.test(n)) return "national champions";
  if (g.league === "cfb") {
    if (/^FCS Championship$/i.test(n)) return "FCS national champions";
    const m = /^(.+?) Championship(?: Game)?$/i.exec(n);   // "SEC Championship", "Big Ten Championship"
    return m && !/bowl/i.test(m[1]) ? `${m[1]} champions` : null;
  }
  if (g.league === "chk" && /Frozen Four/i.test(n) && /Final|Championship/i.test(n)) return "national champions";
  if (g.league === "cbb" || g.league === "chk") {
    const m = /^(.+?) (?:Championship|Tournament) - Final$/i.exec(n);   // "Mountain West Championship - Final"
    return m ? `${m[1]} tournament champions` : null;
  }
  return null;
}
// Where champions gear is sold: the league's official shop for the team (pro), or a shopping search (college).
export function champGearUrl(league: string, w: Team, title: string): string {
  const slug = w.full.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const shop: Record<string, string> = { nhl: "https://shop.nhl.com/", nfl: "https://www.nflshop.com/", mlb: "https://www.mlbshop.com/", nba: "https://store.nba.com/", wnba: "https://store.wnba.com/" };
  if (shop[league]) return shop[league] + slug;
  return `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(`${w.full} ${title.replace(/ champions$/, "")} champions gear`)}`;
}

// ---- Followed players: a "big game" line once the game is final.
// NHL 2+ points (goalies: shutout or 40+ saves) · NBA 25+ points or a double-double (WNBA 20+, college 20+)
// NFL/college 100+ rushing or receiving yards, 300+ passing yards, or 2+ touchdowns (3+ passing)
// MLB a home run or 3+ hits (pitchers: 8+ strikeouts, or 6+ innings without an earned run)
export function bigGameLine(league: string, rows: { group: string; s: Record<string, number> }[]): string | null {
  if (!rows.length) return null;
  const n = (k: string, g?: RegExp) => rows.filter(r => !g || g.test(r.group)).reduce((a, r) => a + (r.s[k] ?? 0), 0);
  const pl = (x: number, one: string, many = one + "s") => `${x} ${x === 1 ? one : many}`;
  const mx = (k: string, f: (r: any) => boolean = () => true) => Math.max(0, ...rows.filter(f).map(r => r.s[k] ?? 0));
  if (league === "nhl") {
    // A skater can be listed twice (forwards and skaters): take each number once.
    const goalie = rows.some(r => "SV" in r.s);
    if (goalie) {
      const sv = mx("SV"), ga = mx("GA");
      return ga === 0 && sv > 0 ? `a shutout with ${pl(sv, "save")}` : sv >= 40 ? `${sv} saves` : null;
    }
    const g = mx("G"), a = mx("A");
    return g + a >= 2 ? [g ? pl(g, "goal") : "", a ? pl(a, "assist") : ""].filter(Boolean).join(", ") : null;
  }
  if (["nba", "wnba", "cbb"].includes(league)) {
    const pts = n("PTS"), reb = n("REB"), ast = n("AST"), stl = n("STL"), blk = n("BLK");
    const dd = [pts, reb, ast, stl, blk].filter(x => x >= 10).length >= 2;
    if (pts < (league === "nba" ? 25 : 20) && !dd) return null;
    return [`${pts} points`, reb >= 5 ? `${reb} rebounds` : "", ast >= 5 ? `${ast} assists` : "", stl >= 3 ? `${stl} steals` : "", blk >= 3 ? `${blk} blocks` : ""].filter(Boolean).join(", ");
  }
  if (league === "nfl" || league === "cfb") {
    const pyd = n("YDS", /pass/i), ptd = n("TD", /pass/i), ryd = n("YDS", /rush/i), rtd = n("TD", /rush/i), cyd = n("YDS", /receiv/i), ctd = n("TD", /receiv/i), rec = n("REC", /receiv/i);
    const big = pyd >= 300 || ptd >= 3 || ryd >= 100 || cyd >= 100 || rtd + ctd >= 2;
    if (!big) return null;
    return [pyd >= 100 ? `${pyd} passing yards${ptd ? `, ${pl(ptd, "TD pass", "TD passes")}` : ""}` : "",
      ryd >= 30 || rtd ? `${ryd} rushing yards${rtd ? ` and ${pl(rtd, "TD")}` : ""}` : "",
      cyd >= 30 || ctd ? `${pl(rec, "catch", "catches")} for ${cyd} yards${ctd ? ` and ${pl(ctd, "TD")}` : ""}` : ""].filter(Boolean).join(", ");
  }
  if (league === "mlb") {
    // Unnamed groups: pitching rows have IP, batting rows have AB.
    const pitch = rows.find(r => "IP" in r.s);
    if (pitch) {
      const k = pitch.s.K ?? 0, ip = pitch.s.IP ?? 0, er = pitch.s.ER ?? 0;
      if (k >= 8 || (ip >= 6 && er === 0)) return `${ip} innings, ${pl(k, "strikeout")}, ${pl(er, "earned run")}`;
    }
    const bat = rows.find(r => "AB" in r.s);
    if (bat) {
      const h = bat.s.H ?? 0, ab = bat.s.AB ?? 0, hr = bat.s.HR ?? 0, rbi = bat.s.RBI ?? 0;
      if (hr >= 1 || h >= 3) return [`${h}-for-${ab}`, hr ? pl(hr, "home run") : "", rbi ? `${rbi} RBI` : ""].filter(Boolean).join(", ");
    }
    return null;
  }
  return null;
}
// After the final: one alert per followed player who had a big game. Done once per game (state.pl).
export function playerAlerts(g: Game, prev: GameState | undefined, next: GameState, followed: Player[]): Alert[] {
  if (g.state !== "post" || prev?.pl || !g.summary || !followed.length) return [];
  next.pl = true;
  if (!prev || prev.state === "post") return [];   // first look at an already-finished game: no old news
  const rows = boxPlayers(g.summary);
  const out: Alert[] = [];
  for (const p of followed) {
    const mine = rows.filter(r => r.id === p.id);
    const line = bigGameLine(g.league, mine);
    if (!line) continue;
    const team = p.team_id === g.home.id ? g.home : g.away, opp = team === g.home ? g.away : g.home;
    const res = team.score > opp.score ? "win over" : team.score < opp.score ? "loss to" : "tie with";
    const last = p.name.split(" ").slice(1).join(" ") || p.name;
    out.push({ kind: "player", pid: p.id, game: g, tag: `pl-${g.key}-${p.id}`, title: `⭐ ${last} had a big game`,
      body: `${line[0].toUpperCase()}${line.slice(1)} in ${theTeam(g.league)}${team.name}' ${Math.max(team.score, opp.score)}–${Math.min(team.score, opp.score)} ${res} ${opp.full || opp.name}`.replace(/s' /, "s' ").replace(/([^s])' /, "$1's ") });
  }
  return out;
}

// New highlight clips and milestones since last time. The first time we see a game that's
// already under way, existing clips/milestones are just recorded (no flood of old alerts).
export function summaryEvents(g: Game, prev: GameState | undefined, next: GameState): Alert[] {
  const alerts: Alert[] = [];
  const sm = g.summary;
  if (!sm) return alerts;
  const quietStart = !prev || !prev.state || prev.state !== "pre";
  const matchup = `${g.away.name} @ ${g.home.name}`;
  // Highlights
  const vids = (sm.videos ?? []).filter((v: any) => v?.id && v?.links?.web?.href);
  const seenV = new Set(prev?.vids ?? []);
  const baseV = prev?.vids === undefined && quietStart;
  let sent = 0;
  for (const v of vids) {
    const id = String(v.id);
    if (seenV.has(id)) continue;
    seenV.add(id);
    if (baseV || sent >= 3) continue;
    sent++;
    const secs = Number(v.duration) || 0;
    alerts.push({ kind: "highlight", game: g, tag: `hl-${g.key}-${id}`, url: v.links.web.href,
      title: `🎬 ${String(v.headline ?? "New highlight").slice(0, 90)}`,
      body: `${matchup}${secs ? ` · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : ""} · tap to watch` });
  }
  next.vids = [...seenV].slice(-200);
  // Milestones
  const seenM = new Set(prev?.ms ?? []);
  const baseM = prev?.ms === undefined && quietStart;
  for (const m of milestonesFor(g.league, sm)) {
    if (seenM.has(m.key)) continue;
    seenM.add(m.key);
    if (baseM) continue;
    alerts.push({ kind: "milestone", game: g, tag: `ms-${g.key}-${m.key}`, title: `🔥 ${m.text}`, body: `${score(g)} · ${g.detail}`, who: m.key.split("|")[0] });
  }
  next.ms = [...seenM];
  return alerts;
}

// ============================================================ golf, racing, UFC (people, not teams)
export const EVENT_LEAGUES: Record<string, { path: string; kind: "golf" | "race" | "fight"; emoji: string }> = {
  pga: { path: "golf/pga", kind: "golf", emoji: "⛳" },
  f1: { path: "racing/f1", kind: "race", emoji: "🏁" },
  nascar: { path: "racing/nascar-premier", kind: "race", emoji: "🏁" },
  ufc: { path: "mma/ufc", kind: "fight", emoji: "🥊" },
};
const personName = (c: any) => c?.athlete?.displayName ?? c?.athlete?.fullName ?? "";
export const likesPerson = (favs: Set<string>, name: string) =>
  !!name && (favs.has(name.toLowerCase()) || favs.has(name.split(" ").slice(-1)[0].toLowerCase()));

// One event's alerts for people who follow someone in it. Returns per-user alerts and new state.
export function eventAlerts(lg: string, ev: any, prev: any, users: User[]): { sends: { user: User; alert: Alert }[]; next: any } {
  const L = EVENT_LEAGUES[lg];
  const sends: { user: User; alert: Alert }[] = [];
  const next: any = { ...(prev ?? {}) };
  const first = !prev || !prev.seen;
  next.seen = true;
  const name = ev.name ?? ev.shortName ?? L.kind;
  const fans = (names: string[]) => users.filter(u => u.notify_events && u.leagues.includes(lg) && names.some(n => likesPerson(u.favs, n)));
  const tag = `ev-${lg}-${ev.id}`;
  const st = (c: any) => c?.status?.type?.state ?? "pre";
  if (L.kind === "golf") {
    const comp = (ev.competitions ?? [])[0] ?? {};
    const ps = (comp.competitors ?? []).slice().sort((a: any, b: any) => (a.order ?? 999) - (b.order ?? 999));
    const leader = ps[0] && ps[0].score != null ? personName(ps[0]) : "";
    const state = ev.status?.type?.state ?? st(comp);
    if (state === "in" && leader && leader !== prev?.leader && !first)
      for (const u of fans([leader])) sends.push({ user: u, alert: { kind: "event", game: null, tag, title: `⛳ ${leader} takes the lead`, body: `${name} · ${ps[0].score}` } });
    if (state === "post" && !prev?.final && !first) {
      const pos = (c: any) => { const same = ps.filter((x: any) => x.score === c.score); return (same.length > 1 ? "T" : "") + (same[0].order ?? "?"); };
      for (const u of fans(ps.map(personName))) {
        const mine = ps.filter((c: any) => likesPerson(u.favs, personName(c))).slice(0, 4).map((c: any) => `${personName(c)} ${pos(c)} (${c.score})`);
        sends.push({ user: u, alert: { kind: "event", result: true, game: null, tag, title: `⛳ Final: ${name}`, body: `Winner: ${leader} (${ps[0]?.score ?? ""}). ${mine.length ? "Yours: " + mine.join(", ") : ""}` } });
      }
    }
    next.leader = leader; if (state === "post") next.final = true;
  } else if (L.kind === "race") {
    const comps = ev.competitions ?? [];
    const ab = (c: any) => String(c?.type?.abbreviation ?? "");
    const race = comps.find((c: any) => /^race$/i.test(ab(c))) ?? comps[comps.length - 1] ?? {};
    const qual = comps.find((c: any) => /^qual/i.test(ab(c)));
    const order = (c: any) => (c?.competitors ?? []).slice().sort((a: any, b: any) => (a.order ?? 999) - (b.order ?? 999));
    if (qual && st(qual) === "post" && !prev?.qual && !first) {
      const r = order(qual);
      for (const u of fans(r.map(personName))) {
        const mine = r.filter((c: any) => likesPerson(u.favs, personName(c))).map((c: any) => `${personName(c)} P${c.order}`);
        sends.push({ user: u, alert: { kind: "event", game: null, tag, title: likesPerson(u.favs, personName(r[0])) ? `🏁 ${personName(r[0])} takes pole!` : `🏁 Qualifying: ${name}`, body: `Pole: ${personName(r[0])}. Yours: ${mine.join(", ")}` } });
      }
    }
    if (qual && st(qual) === "post") next.qual = true;
    if (st(race) === "in" && !prev?.raceIn && !first) {
      const tv = [...new Set((race.broadcasts ?? []).flatMap((b: any) => b.names ?? []))].join(", ");
      for (const u of users.filter(x => x.notify_events && x.leagues.includes(lg) && x.favs.size))
        sends.push({ user: u, alert: { kind: "event", game: null, tag, title: `🏁 ${name} is underway`, body: tv ? `Watch on ${tv}` : "Green flag!" } });
    }
    if (st(race) !== "pre") next.raceIn = true;
    if (st(race) === "post" && !prev?.final && !first) {
      const r = order(race);
      for (const u of fans(r.map(personName))) {
        const mine = r.filter((c: any) => likesPerson(u.favs, personName(c))).map((c: any) => `${personName(c)} P${c.order}`);
        sends.push({ user: u, alert: { kind: "event", result: true, game: null, tag, title: `🏁 ${personName(r[0])} wins ${name}`, body: `Yours: ${mine.join(", ")}` } });
      }
    }
    if (st(race) === "post") next.final = true;
  } else {
    // UFC: each bout separately.
    next.bouts = { ...(prev?.bouts ?? {}) };
    for (const b of ev.competitions ?? []) {
      const cs = b.competitors ?? [];
      if (cs.length < 2) continue;
      const [a, c] = [personName(cs[0]), personName(cs[1])];
      const was = prev?.bouts?.[b.id], now = st(b);
      next.bouts[b.id] = now;
      if (first || was === now) continue;
      const who = fans([a, c]);
      if (now === "in") for (const u of who) sends.push({ user: u, alert: { kind: "event", game: null, tag: `${tag}-${b.id}`, title: `🥊 ${a} vs ${c} is starting`, body: name } });
      if (now === "post") {
        const w = cs.find((x: any) => x.winner), l = cs.find((x: any) => !x.winner);
        const how = b.status?.result?.displayName ?? b.status?.result?.name ?? "";
        for (const u of who) sends.push({ user: u, alert: { kind: "event", result: true, game: null, tag: `${tag}-${b.id}`,
          title: w ? `🥊 ${personName(w)} def. ${personName(l)}` : `🥊 ${a} vs ${c}: ${b.status?.type?.shortDetail ?? "Final"}`, body: [how, name].filter(Boolean).join(" · ") } });
      }
    }
  }
  return { sends, next };
}

// ============================================================ team news, schedule changes, tickets, standings
export const NEWS_WORDS = /injur|ruled out|out for|surgery|\btorn\b|injured reserve|\bIR\b|placed on|activated|day-to-day|questionable|doubtful|trade[sd]?\b|acquire|\bsign(s|ed|ing)?\b|extension|releas|waive|suspend|fired|hires?\b|hired/i;
export function newsFor(article: any, favs: Set<string>): string | null {
  const teams = (article.categories ?? []).filter((c: any) => c.type === "team").map((c: any) => String(c.description ?? c.team?.description ?? ""));
  const team = teams.find((t: string) => favs.has(t.toLowerCase()));
  if (!team) return null;
  return NEWS_WORDS.test(`${article.headline ?? ""} ${article.description ?? ""}`) ? team : null;
}
const CLINCH: Record<string, string> = { x: "clinched a playoff spot", y: "clinched the division", z: "clinched a first-round bye", "*": "clinched the top seed", e: "were eliminated from playoff contention" };

// "Starting soon" depends on each person's lead time, so it's worked out per person.
export function startAlerts(g: Game, users: User[], prev: GameState | undefined, now: number): { alerts: Alert[]; sentTo: string[] } {
  const sent = new Set(prev?.startSent ?? []);
  const alerts: Alert[] = [];
  if (g.state !== "pre" || g.tbd || g.postponed || !Number.isFinite(g.start)) return { alerts, sentTo: [...sent] };
  const minsAway = (g.start - now) / 60000;
  for (const u of users) {
    if (!u.notify_start || sent.has(u.id) || !follows(u, g)) continue;
    if (minsAway <= u.notify_start_minutes && minsAway > -5) {
      const when = new Intl.DateTimeFormat("en-US", { timeZone: u.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(g.start));
      const mins = Math.max(0, Math.round(minsAway));
      alerts.push({
        kind: "start", game: g, onlyUser: u.id, tag: `start-${g.key}`,
        title: `${LEAGUES[g.league].emoji} ${g.away.name} @ ${g.home.name} ${mins <= 1 ? "starting now" : `in ${mins} min`}`,
        body: `${when}${g.tv ? ` on ${g.tv}` : ""}.`,
      });
      sent.add(u.id);
    }
  }
  return { alerts, sentTo: [...sent] };
}

export const wants = (u: User, a: Alert): boolean => !!({
  score: u.notify_scores, final: u.notify_final, big: u.notify_big_plays, close: u.notify_big_plays, start: u.notify_start,
  digest: u.notify_digest, highlight: u.notify_highlights, milestone: u.notify_milestones, drama: u.notify_drama,
  period: u.notify_periods, news: u.notify_news, schedule: u.notify_schedule, standings: u.notify_standings,
  tickets: u.notify_tickets, event: u.notify_events, player: true,
} as Record<string, boolean | undefined>)[a.kind];

// ============================================================ morning summary
export function localParts(tz: string, at: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(at)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, ymd: `${p.year}${p.month}${p.day}`, hour: Number(p.hour) };
}

export function digestFor(u: User, yesterday: Game[], today: Game[]): { title: string; body: string } | null {
  const mine = (gs: Game[]) => gs.filter(g => follows(u, g));
  const results = mine(yesterday).filter(g => g.state === "post").map(g => {
    const f = favSide(u, g)!, o = f === g.home ? g.away : g.home;
    const wl = f.score > o.score ? "W" : f.score < o.score ? "L" : "T";
    return `${f.name} ${f.score}–${o.score} ${o.name} (${wl})`;
  });
  const upcoming = mine(today).filter(g => g.state !== "post" && !g.postponed).sort((a, b) => a.start - b.start).map(g => {
    const f = favSide(u, g)!, o = f === g.home ? g.away : g.home;
    const when = g.tbd ? "TBD" : new Intl.DateTimeFormat("en-US", { timeZone: u.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(g.start));
    return `${f.name} ${f === g.home ? "vs" : "@"} ${o.name} ${when}`;
  });
  if (!results.length && !upcoming.length) return null;
  const parts = [];
  if (results.length) parts.push(`Last night: ${results.join("; ")}.`);
  if (upcoming.length) parts.push(`Today: ${upcoming.join("; ")}.`);
  let body = parts.join(" ");
  if (body.length > 230) body = body.slice(0, 227) + "…";
  return { title: `☀️ Good morning${u.name ? ", " + u.name : ""}`, body };
}


// ============================================================ group chat alerts
// Each member chooses per group: every message ("all"), only @mentions, or off.
export type ChatMsg = { id: number; group_id: string; user_id: string | null; thread: string; thread_title: string; body: string; app?: any };
export type Member = { group_id: string; user_id: string; display_name: string; chat_notify: string };

export function mentions(body: string, name: string): boolean {
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const first = name.trim().split(/\s+/)[0];
  const re = new RegExp(`@(${esc(name.trim())}|${esc(first)})(?![\\w])`, "i");
  return re.test(body);
}

// Returns one alert per person per thread (several messages become "3 new messages").
export function chatAlertsFor(msgs: ChatMsg[], members: Member[], groupNames: Map<string, string>, appUrl: string) {
  const out = new Map<string, { user: string; title: string; body: string; tag: string; url: string; count: number; mentioned: boolean }>();
  const name = (g: string, u: string | null) => members.find(m => m.group_id === g && m.user_id === u)?.display_name ?? "Someone";
  for (const m of msgs) {
    if (m.app?.kind === "lock") continue;   // "picks locked" posts sit quietly in the chat (no phone alert)
    for (const mem of members) {
      if (mem.group_id !== m.group_id || mem.user_id === m.user_id || mem.chat_notify === "off") continue;
      const mentioned = mentions(m.body, mem.display_name);
      if (mem.chat_notify === "mentions" && !mentioned) continue;
      const key = `${mem.user_id}|${m.group_id}|${m.thread}`;
      const where = m.thread === "general" ? "" : `${m.thread_title.split(" · ")[0] || "Game"}: `;
      const body = (m.app?.body ? m.app.body : where + m.body).slice(0, 180);
      const prev = out.get(key);
      const group = groupNames.get(m.group_id) ?? "your group";
      const author = m.app ? "🏆 Pick'em" : name(m.group_id, m.user_id);
      out.set(key, {
        user: mem.user_id, tag: `chat-${m.group_id}-${m.thread}`,
        url: `${appUrl}#chat/${m.group_id}/${m.thread}`,
        count: (prev?.count ?? 0) + 1, mentioned: (prev?.mentioned ?? false) || mentioned,
        title: m.app && !prev ? `${m.app.title ?? "🏆 Pick'em"} · ${group}` : (prev?.mentioned || mentioned) ? `💬 ${author} mentioned you · ${group}` : `💬 ${author} · ${group}`,
        body: prev ? `${prev.count + 1} new messages. Latest: ${body}` : body,
      });
    }
  }
  return [...out.values()];
}

async function chatRun(d: Deps, phones: Map<string, any[]>, log: any, outbox: { userId: string; payload: any; ttl: number }[]) {
  const { data: meta, error } = await d.db.from("notify_meta").select("value").eq("key", "chat_last_id").maybeSingle();
  if (error) { if (!/does not exist|schema cache/i.test(error.message)) log.errors.push("chat: " + error.message); return; }  // chat not set up
  const { data: newest } = await d.db.from("messages").select("id").order("id", { ascending: false }).limit(1);
  const top = newest?.[0]?.id ?? 0;
  if (!meta) {   // first run: start from now, don't replay old messages
    await d.db.from("notify_meta").upsert({ key: "chat_last_id", value: String(top) });
    return;
  }
  const since = Number(meta.value) || 0;
  if (top <= since) return;
  const { data: msgs } = await d.db.from("messages").select("id,group_id,user_id,thread,thread_title,body,deleted,app")
    .gt("id", since).order("id").limit(500);
  const live = (msgs ?? []).filter((m: any) => !m.deleted);
  const last = (msgs ?? []).at(-1)?.id ?? since;
  if (live.length) {
    const groupIds = [...new Set(live.map((m: any) => m.group_id))];
    const { data: members } = await d.db.from("group_members").select("group_id,user_id,display_name,chat_notify").in("group_id", groupIds);
    const { data: groups } = await d.db.from("groups").select("id,name").in("id", groupIds);
    const names = new Map<string, string>((groups ?? []).map((g: any) => [g.id, g.name]));
    for (const a of chatAlertsFor(live, members ?? [], names, d.appUrl)) {
      if (!phones.has(a.user)) continue;
      outbox.push({ userId: a.user, ttl: 6 * 3600, payload: { title: a.title, body: a.body, tag: a.tag, url: a.url } });
      log.chat++;
    }
  }
  await d.db.from("notify_meta").upsert({ key: "chat_last_id", value: String(last) });
}

// ============================================================ pick'em grading
// Every 5 minutes: picks for games that started 2+ hours ago get checked against ESPN's final.
// A pick changed after the real start time counts as void (so nobody can pick after kickoff).
export function gradePick(pick: { team_id: string; updated_at: string }, game: { winner: string | null; tie: boolean; start: number }): "win" | "loss" | "push" | "void" {
  if (Date.parse(pick.updated_at) > game.start + 60e3) return "void";
  if (game.tie) return "push";
  return pick.team_id === game.winner ? "win" : "loss";
}
async function pickemRun(d: Deps, log: any) {
  const { data: rows, error } = await d.db.from("pickem_picks").select("league,event_id")
    .is("result", null).lt("starts_at", new Date(d.now - 2 * 3600e3).toISOString()).limit(1000);
  if (error) { if (!/does not exist|schema cache/i.test(error.message)) log.errors.push("pickem: " + error.message); return; }
  const events = [...new Map(((rows ?? []) as any[]).map(r => [`${r.league}|${r.event_id}`, r])).values()].slice(0, 40);
  for (const ev of events) {
    const path = LEAGUES[ev.league]?.path ?? (ev.league === "wnba" ? "basketball/wnba" : "");
    if (!path) continue;
    let comp: any;
    try { comp = (await d.fetchJSON(`${ESPN}/${path}/summary?event=${ev.event_id}`))?.header?.competitions?.[0]; }
    catch (err) { log.errors.push(`pickem ${ev.league} ${ev.event_id}: ${err}`); continue; }
    if (!comp) continue;
    const st = comp.status?.type ?? {};
    const start = Date.parse(comp.date);
    let verdict: ((p: any) => string) | null = null;
    if (st.state === "post" && st.completed !== false && !/POSTPONED|CANCELED|SUSPENDED/.test(st.name ?? "")) {
      const cs = comp.competitors ?? [];
      const w = cs.find((c: any) => c.winner);
      const tie = !w && cs.length === 2 && num(cs[0].score) === num(cs[1].score);
      const game = { winner: w ? String(w.id ?? w.team?.id) : null, tie, start };
      verdict = p => gradePick(p, game);
    } else if (/POSTPONED|CANCELED/.test(st.name ?? "") && d.now - start > 3 * 86400e3) verdict = () => "void";
    if (!verdict) continue;
    const { data: picks } = await d.db.from("pickem_picks").select("group_id,user_id,contest,team_id,team_name,matchup,updated_at")
      .eq("league", ev.league).eq("event_id", ev.event_id).is("result", null);
    const winner = (comp.competitors ?? []).find((c: any) => c.winner);
    const graded: any[] = [];
    for (const p of (picks ?? []) as any[]) {
      const result = verdict(p);
      await d.db.from("pickem_picks").update({ result, winner_id: winner ? String(winner.id ?? winner.team?.id) : null, graded_at: new Date(d.now).toISOString() })
        .eq("group_id", p.group_id).eq("user_id", p.user_id).eq("contest", p.contest).eq("league", ev.league).eq("event_id", ev.event_id);
      graded.push({ ...p, result });
      log.graded = (log.graded ?? 0) + 1;
    }
    // Lone pick that came through: tell the group.
    if (winner && graded.length) {
      try { await upsetPosts(d, ev, comp, graded); } catch (err) { log.errors.push(`pickem upset ${ev.event_id}: ${err}`); }
    }
  }
  // NFL / college football picks saved without their official week (older app versions): look it up on ESPN.
  const { data: noWeek } = await d.db.from("pickem_picks").select("league,event_id").in("contest", ["nfl", "cfb"]).like("period", "____-__-__").limit(1000);
  for (const ev of [...new Map(((noWeek ?? []) as any[]).map(r => [`${r.league}|${r.event_id}`, r])).values()].slice(0, 15)) {
    const path = LEAGUES[ev.league]?.path;
    if (!path) continue;
    try {
      const h = (await d.fetchJSON(`${ESPN}/${path}/summary?event=${ev.event_id}`))?.header ?? {};
      const year = h.season?.year, type = h.season?.type, week = typeof h.week === "number" ? h.week : h.week?.number;
      if (year && type && week) await d.db.from("pickem_picks").update({ period: `${year}-${type}-${week}` })
        .in("contest", ["nfl", "cfb"]).eq("league", ev.league).eq("event_id", ev.event_id);
    } catch (err) { log.errors.push(`pickem week lookup ${ev.event_id}: ${err}`); }
  }
  // Tiebreaker totals for finished games.
  const { data: tbs } = await d.db.from("pickem_tiebreaks").select("league,event_id")
    .is("actual", null).lt("starts_at", new Date(d.now - 2 * 3600e3).toISOString()).limit(200);
  for (const ev of [...new Map(((tbs ?? []) as any[]).map(r => [`${r.league}|${r.event_id}`, r])).values()].slice(0, 10)) {
    const path = LEAGUES[ev.league]?.path ?? (ev.league === "wnba" ? "basketball/wnba" : "");
    if (!path) continue;
    try {
      const comp = (await d.fetchJSON(`${ESPN}/${path}/summary?event=${ev.event_id}`))?.header?.competitions?.[0];
      const st = comp?.status?.type ?? {};
      let actual: number | null = null;
      if (st.state === "post" && st.completed !== false) actual = (comp.competitors ?? []).reduce((t: number, c: any) => t + (num(c.score) ?? 0), 0);
      else if (/POSTPONED|CANCELED/.test(st.name ?? "") && d.now - Date.parse(comp.date) > 3 * 86400e3) actual = -1;   // no game: guesses don't count
      if (actual !== null) await d.db.from("pickem_tiebreaks").update({ actual }).eq("league", ev.league).eq("event_id", ev.event_id);
    } catch (err) { log.errors.push(`tiebreak ${ev.event_id}: ${err}`); }
  }
}

// ============================================================ pick'em in the group chat
// The app posts to each group's General chat (unless the owner turned it off): picks locking,
// a lone pick that won, and Tuesday's weekly winner. Written as plain text too, for previews and alerts.
// A group can run several Pick'ems (one per league, plus "teams"); each gets its own posts.
// NFL and college football picks count toward the league's official week: period "YEAR-SEASONTYPE-WEEK".
export const OFFICIAL_WEEKS: Record<string, boolean> = { nfl: true, cfb: true };
export const OFFICIAL_RE = /^\d{4}-[1-4]-\d{1,2}$/;
const NFL_POST: Record<number, string> = { 1: "Wild Card weekend", 2: "Divisional round", 3: "Championship weekend", 4: "Pro Bowl week", 5: "Super Bowl week" };
export function officialLabel(contest: string, type: number, week: number) {
  if (type === 3) return contest === "nfl" ? NFL_POST[week] ?? `Playoffs Week ${week}` : "Bowl season";
  return `${type === 1 ? "Preseason " : ""}Week ${week}`;
}
export const CONTEST_NAME: Record<string, string> = { nfl: "NFL", cfb: "College Football", nba: "NBA", wnba: "WNBA", nhl: "NHL", mlb: "MLB", cbb: "College Hoops", chk: "College Hockey", teams: "Our Teams" };
const contestsOf = (pickem: any): string[] => [...((pickem ?? {}).leagues ?? []), ...(((pickem ?? {}).teams ?? []).length ? ["teams"] : [])];
type PickRow = { group_id: string; user_id: string; contest?: string; league: string; event_id: string; team_id: string; team_name: string; matchup: string; starts_at: string; result?: string | null };
type Post = { title: string; body: string; lines?: string[]; action: "picks" | "results" | "board"; kind: string; contest?: string };
// "🔒 Picks locked" -> "🔒 NFL picks locked" when we know which Pick'em it is.
export function forContest(post: Post | null, contest?: string): Post | null {
  if (!post || !contest || !CONTEST_NAME[contest]) return post;
  const name = CONTEST_NAME[contest];
  const title = post.kind === "lock" ? `🔒 ${name} picks locked` : post.kind === "upset" ? `🎯 ${name} upset alert` : post.title.replace(/^🏆 /, `🏆 ${name} · `);
  return { ...post, title, contest };
}
const first = (n: string) => (n || "Someone").trim().split(/\s+/)[0];
export function joinNames(ns: string[]) { return ns.length <= 1 ? (ns[0] ?? "") : ns.length === 2 ? `${ns[0]} and ${ns[1]}` : `${ns.slice(0, -1).join(", ")} and ${ns.at(-1)}`; }

// One post for games that just locked in a group (any game at least one person picked).
export function lockPost(picks: PickRow[], names: Map<string, string>): Post | null {
  const games = new Map<string, PickRow[]>();
  for (const p of picks) games.set(`${p.league}:${p.event_id}`, [...(games.get(`${p.league}:${p.event_id}`) ?? []), p]);
  const info = [...games.values()].filter(ps => ps.length >= 1).sort((a, b) => b.length - a.length).map(ps => {
    const sides = new Map<string, PickRow[]>();
    for (const p of ps) sides.set(p.team_id, [...(sides.get(p.team_id) ?? []), p]);
    const ord = [...sides.values()].sort((a, b) => b.length - a.length);
    const lone = ord.length === 2 && ord[1].length === 1 && ord[0].length >= 2 ? ord[1][0] : null;
    const all = ps.length === 2 ? "both" : `all ${ps.length}`;
    const solo = ps.length === 1 ? first(names.get(ps[0].user_id) ?? "") : "";
    const split = solo ? `${solo} took the ${ps[0].team_name}` : ord.length === 1 ? `${all} took the ${ord[0][0].team_name}` : ord.map(x => `${x.length} took the ${x[0].team_name}`).join(", ");
    return { matchup: ps[0].matchup, split, short: solo ? `${solo} took the ${ps[0].team_name}` : ord.length === 1 ? `${all} ${ord[0][0].team_name}` : ord.map(x => `${x.length} ${x[0].team_name}`).join(", "),
      lone: lone ? `only ${first(names.get(lone.user_id) ?? "")} took the ${lone.team_name}` : "" };
  });
  if (!info.length) return null;
  if (info.length === 1) {
    const g = info[0];
    return { kind: "lock", title: "🔒 Picks locked", body: `${g.matchup} picks are locked: ${g.split}.${g.lone ? ` ${g.lone[0].toUpperCase()}${g.lone.slice(1)}!` : ""}`, action: "results" };
  }
  const lines = info.map(g => `${g.matchup}: ${g.short}${g.lone ? ` (${g.lone})` : ""}`);
  // Every game is kept (the app shows 5 and a "+N more" that opens the rest in the chat).
  return { kind: "lock", title: "🔒 Picks locked", body: `${info.length} games just locked.`, lines: lines.slice(0, 40), action: "results" };
}

// A team only one person picked won, and at least two others picked against it.
export function upsetPost(graded: PickRow[], winnerId: string, score: string, names: Map<string, string>): Post | null {
  const w = graded.filter(p => p.team_id === winnerId && p.result === "win"), l = graded.filter(p => p.team_id !== winnerId && p.result === "loss");
  if (w.length !== 1 || l.length < 2) return null;
  const who = first(names.get(w[0].user_id) ?? "");
  return { kind: "upset", title: "🎯 Upset alert", body: `${w[0].team_name} win ${score}. ${who} was the only one to pick them.`, action: "board" };
}
async function upsetPosts(d: Deps, ev: { league: string; event_id: string }, comp: any, graded: PickRow[]) {
  const cs = comp.competitors ?? [], w = cs.find((c: any) => c.winner), o = cs.find((c: any) => c !== w);
  if (!w || !o) return;
  const winnerId = String(w.id ?? w.team?.id), score = `${num(w.score)}–${num(o.score)}`;
  const byGroup = new Map<string, PickRow[]>();   // "group|contest"
  for (const p of graded) { const k = `${p.group_id}|${p.contest ?? ""}`; byGroup.set(k, [...(byGroup.get(k) ?? []), { ...p, league: ev.league, event_id: ev.event_id }]); }
  const groups = await postingGroups(d, [...new Set(graded.map(p => p.group_id))]);
  for (const [gk, ps] of byGroup) {
    const [gid, contest] = gk.split("|");
    if (!groups.has(gid)) continue;
    const key = `pk:upset:${gid}:${contest}:${ev.league}:${ev.event_id}`;
    if ((await seenGet(d, [key])).has(key)) continue;
    const post = forContest(upsetPost(ps, winnerId, score, await memberNames(d, gid)), contest);
    if (post) await postToGroup(d, gid, post);
    await seenSet(d, [{ key, value: "1" }]);
  }
}

// Weekly winner, from picks in last week's Tuesday–Monday window (and the tiebreaker if tied).
export type WeekRow = { user_id: string; wins: number; losses: number; guess?: number | null; actual?: number | null };
export function weekPost(rows: WeekRow[], names: Map<string, string>, label: string, seasonBefore: Map<string, number>, seasonNow: { user_id: string; w: number; l: number }[]): Post | null {
  const played = rows.filter(r => r.wins + r.losses > 0);
  if (!played.length) return null;
  const best = Math.max(...played.map(r => r.wins));
  let top = played.filter(r => r.wins === best);
  const nm = (u: string) => first(names.get(u) ?? "");
  const rec = (r: WeekRow) => `${r.wins}–${r.losses}`;
  let body: string;
  if (top.length > 1) {
    const withGuess = top.filter(r => r.guess != null && r.actual != null && r.actual >= 0);
    if (withGuess.length) {
      const off = (r: WeekRow) => Math.abs((r.guess as number) - (r.actual as number));
      const closest = Math.min(...withGuess.map(off));
      const tb = withGuess.filter(r => off(r) === closest);
      body = `${joinNames(top.map(r => nm(r.user_id)))} ${top.length === 2 ? "both" : "all"} went ${rec(top[0])}. ` +
        (tb.length === 1 ? `${nm(tb[0].user_id)} wins the tiebreaker (guessed ${tb[0].guess}, actual ${tb[0].actual}).` : `The tiebreaker was a tie too, so they share it.`);
      top = tb;
    } else body = `${joinNames(top.map(r => nm(r.user_id)))} tied at ${rec(top[0])}, so they share it.`;
  } else body = `${nm(top[0].user_id)} went ${rec(top[0])}${played.length > 1 ? ", best in the group" : ""}.`;
  // Season top 3 with places moved since before this week.
  const order = (m: { user_id: string; w: number }[]) => [...m].sort((a, b) => b.w - a.w || (nm(a.user_id) < nm(b.user_id) ? -1 : 1)).map(x => x.user_id);
  const nowOrder = order(seasonNow), beforeOrder = order(seasonNow.map(x => ({ user_id: x.user_id, w: seasonBefore.get(x.user_id) ?? 0 })));
  const lines = seasonNow.filter(x => x.w + x.l > 0).length >= 1 ? nowOrder.slice(0, 3).map((u, i) => {
    const x = seasonNow.find(s => s.user_id === u)!, was = beforeOrder.indexOf(u), mv = was < 0 ? "" : was > i ? ` ↑${was - i}` : was < i ? ` ↓${i - was}` : "";
    return `${i + 1}. ${nm(u)} · ${x.w}–${x.l}${mv}`;
  }) : undefined;
  return { kind: "week", title: `🏆 ${label} winner${top.length > 1 ? "s" : ""}`, body, lines, action: "board" };
}
// ---- Perfect week: picked every game that counted and got them all right.
const evOff = (e: any) => /POSTPONED|CANCELED|CANCELLED/.test((e.competitions?.[0]?.status?.type ?? e.status?.type ?? {}).name ?? "");
const evRanked = (e: any) => (e.competitions?.[0]?.competitors ?? []).some((c: any) => c?.curatedRank?.current && c.curatedRank.current <= 25);
// The games a Pick'em week offered (same rules as the app's pick list): no postponed games;
// college football, basketball and hockey only when a ranked team plays; optionally only games inside [from, until).
export function eligibleFrom(evs: any[], contest: string, from?: number, until?: number): Set<string> {
  const rankedOnly = contest === "cfb" || contest === "cbb" || contest === "chk";
  return new Set(evs.filter(e => {
    if (evOff(e) || (rankedOnly && !evRanked(e))) return false;
    const t = Date.parse(e.date);
    return from == null || (t >= from && t < (until as number));
  }).map(e => String(e.id)));
}
export function perfectUsers(rows: { user_id: string; event_id: string; result: string | null }[], eligible: Set<string>): { user_id: string; n: number }[] {
  if (!eligible.size) return [];
  const by = new Map<string, { wins: Set<string>; bad: number }>();
  for (const r of rows) {
    const x = by.get(r.user_id) ?? { wins: new Set<string>(), bad: 0 };
    if (r.result === "win") x.wins.add(String(r.event_id)); else if (r.result === "loss") x.bad++;
    by.set(r.user_id, x);
  }
  return [...by.entries()].filter(([, x]) => !x.bad && [...eligible].every(id => x.wins.has(id))).map(([user_id]) => ({ user_id, n: eligible.size }));
}
// Calendar weeks (NBA, NHL, MLB, college hoops, Our Teams): look the week's games up again.
export async function eligibleCalendar(d: Deps, pickem: any, contest: string, from: number): Promise<Set<string>> {
  const until = from + 7 * 864e5, evs: any[] = [];
  if (contest === "teams") {
    for (const t of (pickem?.teams ?? []) as any[]) {
      const L = LEAGUES[t.league]; if (!L) continue;
      const j = await d.fetchJSON(`${ESPN}/${L.path}/teams/${t.id}/schedule`);
      evs.push(...(j?.events ?? []));
    }
    const ids = eligibleFrom(evs, "teams", from, until);
    return ids;
  }
  const L = LEAGUES[contest];
  for (let i = 0; i <= 7; i++) {
    const ymd = localParts("America/Chicago", from + 6 * 3600e3 + i * 864e5).ymd;
    const j = await d.fetchJSON(`${ESPN}/${L.path}/scoreboard?${new URLSearchParams({ ...(L.params ?? {}), dates: ymd })}`);
    evs.push(...(j?.events ?? []));
  }
  return eligibleFrom(evs, contest, from, until);
}

const chicagoDay = (ymd: string) => Date.parse(`${ymd}T12:00:00Z`);   // only for labels
export function weekLabel(startYmd: string) {
  const s = new Date(chicagoDay(startYmd)), e = new Date(chicagoDay(startYmd) + 6 * 86400e3);
  const f = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o }).format(d);
  return `Week of ${f(s, { month: "short", day: "numeric" })}–${f(e, s.getUTCMonth() === e.getUTCMonth() ? { day: "numeric" } : { month: "short", day: "numeric" })}`;
}
// Tuesday 00:00 in Chicago that starts the pick'em week containing t (matches pickem_week_start in the database).
export function weekStart(t: number): { ymd: string; at: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" })
    .formatToParts(new Date(t)).map(x => [x.type, x.value]));
  const back = ({ Tue: 0, Wed: 1, Thu: 2, Fri: 3, Sat: 4, Sun: 5, Mon: 6 } as any)[p.weekday];
  const day = new Date(Date.UTC(+p.year, +p.month - 1, +p.day - back));
  const ymd = day.toISOString().slice(0, 10);
  // Chicago midnight = 05:00 or 06:00 UTC; find which by checking the hour there.
  const at = [5, 6].map(h => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10), h))
    .find(ms => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", hourCycle: "h23" }).format(new Date(ms))) % 24 === 0) ?? Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10), 6);
  return { ymd, at };
}

export const chicagoYmd = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));

// ============================================================ pick'em reminders
// 30 minutes before the day's first game in each Pick'em, a phone alert to members (reminders on) who still
// have games to pick today. Checked every 5 minutes.
type DayGame = { id: string; league: string; start: number; teams: string[] };
export function remindText(name: string, group: string, left: number, first: number, tz: string) {
  const at = new Intl.DateTimeFormat("en-US", { timeZone: tz || "America/Chicago", hour: "numeric", minute: "2-digit" }).format(new Date(first));
  return { title: `🏆 ${name} Pick'em · ${group}`, body: `You have ${left} game${left === 1 ? "" : "s"} to pick today. The first starts at ${at}.` };
}
async function remindRun(d: Deps, phones: Map<string, any[]>, outbox: { userId: string; payload: any; ttl: number }[], log: any) {
  const { data: groups } = await d.db.from("groups").select("id,name,pickem");
  const live = ((groups ?? []) as any[]).filter(g => contestsOf(g.pickem).length);
  if (!live.length) return;
  const ymd = chicagoYmd(d.now), compact = ymd.replace(/-/g, "");
  const boards = new Map<string, Promise<DayGame[]>>();   // league -> today's games (one ESPN call per league per run)
  const today = (lg: string) => {
    if (!boards.has(lg)) boards.set(lg, (async () => {
      const L = LEAGUES[lg];
      if (!L) return [];
      const j = await d.fetchJSON(`${ESPN}/${L.path}/scoreboard?${new URLSearchParams({ ...(L.params ?? {}), dates: compact })}`);
      return ((j?.events ?? []) as any[]).map(e => {
        const cs = e.competitions?.[0]?.competitors ?? [];
        const ranked = cs.some((c: any) => c?.curatedRank?.current && c.curatedRank.current <= 25);
        return { id: String(e.id), league: lg, start: Date.parse(e.date), teams: cs.map((c: any) => String(c?.team?.id ?? "")), ranked, st: e.status?.type?.name ?? "" };
      }).filter((g: any) => Number.isFinite(g.start) && chicagoYmd(g.start) === ymd && !/POSTPONED|CANCELED/.test(g.st) && (!(lg === "cfb" || lg === "cbb" || lg === "chk") || g.ranked));
    })().catch(err => { log.errors.push(`pickem reminder ${lg}: ${err}`); return []; }));
    return boards.get(lg)!;
  };
  for (const g of live) {
    const { data: mem } = await d.db.from("group_members").select("user_id,pk_remind").eq("group_id", g.id);
    const who = ((mem ?? []) as any[]).filter(m => m.pk_remind !== false && phones.has(m.user_id)).map(m => m.user_id);
    if (!who.length) continue;
    for (const contest of contestsOf(g.pickem)) {
      const key = `pk:remind:${g.id}:${contest}:${ymd}`;
      let games: DayGame[] = [];
      if (contest === "teams") {
        const teams = ((g.pickem ?? {}).teams ?? []) as any[];
        for (const lg of [...new Set(teams.map(t => t.league))]) {
          const ids = new Set(teams.filter(t => t.league === lg).map(t => String(t.id)));
          games.push(...(await today(lg)).filter(x => x.teams.some(t => ids.has(t))));
        }
      } else games = await today(contest);
      if (!games.length) continue;
      const first = Math.min(...games.map(x => x.start));
      if (d.now < first - 35 * 60e3 || d.now >= first - 20 * 60e3) continue;   // ~30 minutes before
      if ((await seenGet(d, [key])).has(key)) continue;
      await seenSet(d, [{ key, value: "1" }]);
      const { data: picks } = await d.db.from("pickem_picks").select("user_id,league,event_id").eq("group_id", g.id).eq("contest", contest)
        .in("event_id", games.map(x => x.id));
      const have = new Set(((picks ?? []) as any[]).map(p => `${p.user_id}|${p.league}:${p.event_id}`));
      const { data: subs } = await d.db.from("subscribers").select("id,timezone").in("id", who);
      const tz = new Map(((subs ?? []) as any[]).map(s => [s.id, s.timezone]));
      for (const u of who) {
        const left = games.filter(x => x.start > d.now && !have.has(`${u}|${x.league}:${x.id}`)).length;
        if (!left) continue;
        const t = remindText(CONTEST_NAME[contest] ?? "Pick'em", g.name, left, first, tz.get(u) ?? "America/Chicago");
        outbox.push({ userId: u, ttl: 30 * 60, payload: { ...t, tag: `pk-remind-${g.id}-${contest}`, url: `${d.appUrl}#chat/${g.id}/pickem/${contest}` } });
        log.pkRemind = (log.pkRemind ?? 0) + 1;
      }
    }
  }
}

async function postingGroups(d: Deps, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { data } = await d.db.from("groups").select("id,pickem").in("id", ids);
  return new Set(((data ?? []) as any[]).filter(g => (g.pickem ?? {}).posts !== false).map(g => g.id));
}
async function memberNames(d: Deps, gid: string): Promise<Map<string, string>> {
  const { data } = await d.db.from("group_members").select("user_id,display_name").eq("group_id", gid);
  return new Map(((data ?? []) as any[]).map(m => [m.user_id, m.display_name]));
}
async function postToGroup(d: Deps, gid: string, post: Post) {
  const text = [post.title.replace(/^\S+\s/, "") + ": " + post.body, ...(post.lines ?? [])].join("\n");
  const { error } = await d.db.from("messages").insert({ group_id: gid, user_id: null, thread: "general", thread_title: "", body: text.slice(0, 1000),
    app: { kind: post.kind, title: post.title, body: post.body, lines: post.lines ?? [], action: post.action, contest: post.contest ?? null } });
  if (error) throw new Error(error.message);
}

async function socialRun(d: Deps, log: any, outbox: { userId: string; payload: any; ttl: number }[] = []) {
  // 1) Games that started in the last 15 minutes: one "picks locked" post per group.
  const { data: fresh, error } = await d.db.from("pickem_picks").select("group_id,user_id,contest,league,event_id,team_id,team_name,matchup,starts_at")
    .gt("starts_at", new Date(d.now - 15 * 60e3).toISOString()).lte("starts_at", new Date(d.now).toISOString()).limit(2000);
  if (error) { if (!/does not exist|schema cache/i.test(error.message)) log.errors.push("pickem posts: " + error.message); return; }
  const byGroup = new Map<string, PickRow[]>();   // "group|contest"
  for (const p of (fresh ?? []) as PickRow[]) { const k = `${p.group_id}|${p.contest ?? ""}`; byGroup.set(k, [...(byGroup.get(k) ?? []), p]); }
  const posting = await postingGroups(d, [...new Set(((fresh ?? []) as PickRow[]).map(p => p.group_id))]);
  for (const [gk, ps] of byGroup) {
    const [gid, contest] = gk.split("|");
    if (!posting.has(gid)) continue;
    const keyOf = (p: PickRow) => `pk:lock:${gid}:${contest}:${p.league}:${p.event_id}`;
    const seen = await seenGet(d, [...new Set(ps.map(keyOf))]);
    const ready = ps.filter(p => !seen.has(keyOf(p)));   // even a game only one person picked gets a post
    if (!ready.length) continue;
    // NFL / college football: a post per kickoff window (a few a week). Everything else plays most nights,
    // so only the day's first kickoff gets a post; later games lock quietly.
    const dayKey = `pk:lockday:${gid}:${contest}:${chicagoYmd(d.now)}`;
    if (!OFFICIAL_WEEKS[contest] && (await seenGet(d, [dayKey])).has(dayKey)) { await seenSet(d, [...new Set(ready.map(keyOf))].map(key => ({ key, value: "1" }))); continue; }
    let post = forContest(lockPost(ready, await memberNames(d, gid)), contest);
    if (post && !OFFICIAL_WEEKS[contest]) post = { ...post, title: post.title.replace("picks locked", "picks are locked for today"), body: post.body + " Later games lock when they start." };
    if (!OFFICIAL_WEEKS[contest]) await seenSet(d, [{ key: dayKey, value: "1" }]);
    if (post) { await postToGroup(d, gid, post); log.pkPosts = (log.pkPosts ?? 0) + 1; }
    await seenSet(d, [...new Set(ready.map(keyOf))].map(key => ({ key, value: "1" })));
  }

  // 2) Weekly winners.
  //    NFL / college football: when an official week is over (every game final), "NFL · Week 13 winner".
  //    Everything else: Tuesday from 9 AM (Chicago), for the Tuesday–Monday week before.
  const { data: groups } = await d.db.from("groups").select("id,pickem");
  const live = ((groups ?? []) as any[]).filter(g => (g.pickem ?? {}).posts !== false);
  if (new Date(d.now).getUTCMinutes() % 10 === 7) {
    for (const g of live) for (const contest of contestsOf(g.pickem).filter(c => OFFICIAL_WEEKS[c])) {
      const { data: recent } = await d.db.from("pickem_picks").select("period,starts_at,result").eq("group_id", g.id).eq("contest", contest)
        .gt("starts_at", new Date(d.now - 4 * 86400e3).toISOString()).lt("starts_at", new Date(d.now).toISOString());
      for (const period of new Set(((recent ?? []) as any[]).map(r => r.period).filter((p: string) => OFFICIAL_RE.test(p ?? "")))) {
        const key = `pk:week:${g.id}:${contest}:${period}`;
        if ((await seenGet(d, [key])).has(key)) continue;
        const [year, type, week] = period.split("-").map(Number);
        let board: any;
        try { board = await d.fetchJSON(`${ESPN}/${LEAGUES[contest].path}/scoreboard?${new URLSearchParams({ ...(LEAGUES[contest].params ?? {}), dates: String(year), seasontype: String(type), week: String(week) })}`); }
        catch (err) { log.errors.push(`pickem week ${contest} ${period}: ${err}`); continue; }
        const evs = (board?.events ?? []) as any[];
        const over = evs.length > 0 && evs.every(e => { const st = e.competitions?.[0]?.status?.type ?? e.status?.type ?? {}; return st.state === "post" || /POSTPONED|CANCELED/.test(st.name ?? ""); });
        if (!over) continue;
        const first = Math.min(...evs.map(e => Date.parse(e.date)).filter(Number.isFinite));
        if (await weeklyWinner(d, g.id, contest, period, officialLabel(contest, type, week), first, log, false, outbox, () => Promise.resolve(eligibleFrom(evs, contest)))) await seenSet(d, [{ key, value: "1" }]);
      }
    }
  }
  const cur = weekStart(d.now), prevAt = weekStart(cur.at - 3600e3);
  const hrs = (d.now - cur.at) / 3600e3;
  if (hrs < 9 || hrs > 48) return;
  for (const g of live) for (const contest of contestsOf(g.pickem).filter(c => !OFFICIAL_WEEKS[c])) {
    const key = `pk:week:${g.id}:${contest}:${prevAt.ymd}`;
    if ((await seenGet(d, [key])).has(key)) continue;
    const eligible = async () => {   // only looked up once the post is going out
      try { return await eligibleCalendar(d, g.pickem, contest, prevAt.at); } catch (err) { log.errors.push(`pickem perfect ${contest}: ${err}`); return null; }
    };
    if (await weeklyWinner(d, g.id, contest, prevAt.ymd, weekLabel(prevAt.ymd), prevAt.at, log, hrs >= 36, outbox, eligible)) await seenSet(d, [{ key, value: "1" }]);
  }
}

// Post one Pick'em's winner for one week (period). Returns false to try again later (finals not graded yet).
export async function weeklyWinner(d: Deps, gid: string, contest: string, period: string, label: string, weekStartAt: number, log: any, force = false,
  outbox: { userId: string; payload: any; ttl: number }[] = [], getEligible: (() => Promise<Set<string> | null>) | null = null): Promise<boolean> {
  const { data: wk } = await d.db.from("pickem_picks").select("user_id,result,event_id").eq("group_id", gid).eq("contest", contest).eq("period", period);
  const rows = (wk ?? []) as any[];
  if (rows.some(r => r.result == null) && !force) return false;   // wait for the last finals to be graded
  const by = new Map<string, WeekRow>();
  for (const r of rows) {
    const x = by.get(r.user_id) ?? { user_id: r.user_id, wins: 0, losses: 0 };
    if (r.result === "win") x.wins++; else if (r.result === "loss") x.losses++;
    by.set(r.user_id, x);
  }
  const { data: tb } = await d.db.from("pickem_tiebreaks").select("user_id,guess,actual").eq("group_id", gid).eq("contest", contest).eq("period", period);
  for (const t of (tb ?? []) as any[]) { const x = by.get(t.user_id); if (x) { x.guess = t.guess; x.actual = t.actual; } }
  // This season now and before this week, for the top-3 list. Each pick counts in its own league's season
  // (ESPN's dates, same as the leaderboard), so an Our Teams Twins pick follows the MLB season.
  const starts = await seasonStarts(d);
  const { data: season } = await d.db.from("pickem_picks").select("user_id,result,starts_at,period,league").eq("group_id", gid).eq("contest", contest)
    .gte("starts_at", new Date(d.now - 420 * 86400e3).toISOString()).in("result", ["win", "loss"]);
  const sNow = new Map<string, { user_id: string; w: number; l: number }>(), sBefore = new Map<string, number>();
  for (const r of (season ?? []) as any[]) {
    if (seasonStartOf(starts, r.league, Date.parse(r.starts_at)) !== seasonStartOf(starts, r.league, d.now)) continue;   // an earlier season
    const x = sNow.get(r.user_id) ?? { user_id: r.user_id, w: 0, l: 0 };
    r.result === "win" ? x.w++ : x.l++;
    sNow.set(r.user_id, x);
    if (r.result === "win" && r.period !== period && Date.parse(r.starts_at) < weekStartAt) sBefore.set(r.user_id, (sBefore.get(r.user_id) ?? 0) + 1);
  }
  const names = await memberNames(d, gid);
  const post = forContest(weekPost([...by.values()], names, label, sBefore, [...sNow.values()]), contest);
  // Perfect week: a 🎯 line in the group's post and a phone alert to each person who went perfect.
  const eligible = getEligible ? await getEligible() : null;
  const perfect = eligible ? perfectUsers(rows, eligible) : [];
  if (post && perfect.length) {
    const who = joinNames(perfect.map(p => first(names.get(p.user_id) ?? "")));
    post.body = perfect.length === 1
      ? `🎯 ${who} went ${perfect[0].n}–0, a perfect week!`
      : `${post.body} 🎯 Perfect weeks for ${who} (${perfect[0].n}–0)!`;
  }
  if (post) { await postToGroup(d, gid, post); log.pkPosts = (log.pkPosts ?? 0) + 1; }
  if (perfect.length) {
    const { data: grp } = await d.db.from("groups").select("name").eq("id", gid).maybeSingle();
    for (const p of perfect) {
      outbox.push({ userId: p.user_id, ttl: 24 * 3600, payload: {
        title: "🎯 Perfect week!", body: `You went ${p.n}–0 in ${CONTEST_NAME[contest] ?? "Pick'em"} Pick'em, ${label}${grp?.name ? ` (${grp.name})` : ""}.`,
        tag: `pk-perfect-${gid}-${contest}-${period}`, url: `${d.appUrl}#chat/${gid}/pickem/${contest}` } });
    }
    log.pkPerfect = (log.pkPerfect ?? 0) + perfect.length;
  }
  return true;
}

// ============================================================ the run
type Deps = {
  // deno-lint-ignore no-explicit-any
  db: any;   // Supabase client (service key)
  fetchJSON: (url: string) => Promise<any>;
  send: (sub: { endpoint: string; p256dh: string; auth: string }, payload: string, opts: { TTL: number; urgency: string; topic?: string }) => Promise<void>;
  now: number; appUrl: string;
  fetch?: typeof fetch;   // tests pass a fake
};

export async function run(d: Deps) {
  const log = { users: 0, phones: 0, games: 0, sent: 0, removed: 0, flagged: 0, digests: 0, chat: 0, quiet: 0, seasons: 0, email: "" as string, errors: [] as string[], backup: [] as string[] };
  const sentEps: string[] = [];   // every alert handed to a phone's push service, for delivery receipts

  // People with notifications on, and their phones.
  const { data: subRows, error: e1 } = await d.db.from("subscribers")
    .select("id,name,timezone,leagues,favorite_teams,notify_start,notify_final,notify_scores,notify_big_plays,notify_digest,notify_start_minutes,notify_digest_hour," +
            "notify_highlights,notify_milestones,notify_drama,notify_periods,notify_news,notify_schedule,notify_standings,notify_tickets,notify_ticket_price,notify_events,favorite_players")
    .or("notify_start.eq.true,notify_final.eq.true,notify_scores.eq.true,notify_big_plays.eq.true,notify_digest.eq.true," +
        "notify_highlights.eq.true,notify_milestones.eq.true,notify_drama.eq.true,notify_periods.eq.true,notify_news.eq.true," +
        "notify_schedule.eq.true,notify_standings.eq.true,notify_tickets.eq.true,notify_events.eq.true");
  if (e1) throw new Error("reading subscribers: " + e1.message);
  const { data: phoneRows, error: e2 } = await d.db.from("push_subscriptions").select("endpoint,user_id,p256dh,auth");
  if (e2) throw new Error("reading phones: " + e2.message);
  const phones = new Map<string, any[]>();
  for (const p of (phoneRows ?? []) as any[]) phones.set(p.user_id, [...(phones.get(p.user_id) ?? []), p]);
  const users: User[] = (subRows ?? []).filter((r: any) => phones.has(r.id)).map((r: any) => ({
    ...r, name: r.name ?? "", leagues: (r.leagues ?? []).filter((l: string) => LEAGUES[l] || EVENT_LEAGUES[l]),
    favs: new Set((r.favorite_teams ?? []).map((f: string) => f.toLowerCase())),
    players: (Array.isArray(r.favorite_players) ? r.favorite_players : []).filter((p: any) => p && p.id && p.league && p.team_id)
      .map((p: any) => ({ league: String(p.league), id: String(p.id), name: String(p.name ?? ""), team_id: String(p.team_id), team: p.team })),
  }));
  log.users = users.length; log.phones = phoneRows?.length ?? 0;
  const quiet = new Map<string, { tz: string; start: number; end: number }>();
  {
    const { data: qRows } = await d.db.from("subscribers").select("id,timezone,quiet_start,quiet_end").eq("quiet_hours", true);
    for (const r of (qRows ?? []) as any[]) quiet.set(r.id, { tz: r.timezone, start: r.quiet_start, end: r.quiet_end });
  }
  const hushed = (userId: string) => isQuiet(quiet.get(userId), d.now);

  // Group chat alerts (anyone with a phone registered, whatever their game alerts are).
  const chatOutbox: { userId: string; payload: any; ttl: number }[] = [];
  try { await chatRun(d, phones, log, chatOutbox); } catch (err) { log.errors.push("chat: " + err); }
  if (new Date(d.now).getUTCMinutes() % 5 === 2) { try { await pickemRun(d, log); } catch (err) { log.errors.push("pickem: " + err); } }
  try { await socialRun(d, log, chatOutbox); } catch (err) { log.errors.push("pickem posts: " + err); }
  if (new Date(d.now).getUTCMinutes() % 5 === 4) { try { await remindRun(d, phones, chatOutbox, log); } catch (err) { log.errors.push("pickem reminders: " + err); } }
  const sendTo = async (userId: string, payload: any, opts: { TTL: number; urgency: string; topic?: string }, dead: string[]) => {
    for (const ph of phones.get(userId) ?? []) {
      try { await d.send(ph, JSON.stringify(payload), opts); log.sent++; sentEps.push(ph.endpoint); }
      catch (err: any) {
        if (err?.statusCode === 404 || err?.statusCode === 410) dead.push(ph.endpoint);   // phone turned notifications off
        else log.errors.push(`send ${userId}: ${err?.statusCode ?? ""} ${err?.message ?? err}`);
      }
    }
  };
  const dead: string[] = [];
  // Quiet hours: chat and Pick'em reminders wait (they're skipped, not saved); a perfect week still comes through.
  const chatSend = chatOutbox.filter(c => !hushed(c.userId) || String(c.payload?.tag ?? "").startsWith("pk-perfect"));
  log.quiet = (log.quiet ?? 0) + chatOutbox.length - chatSend.length;
  await Promise.all(chatSend.map(c => sendTo(c.userId, c.payload, { TTL: c.ttl, urgency: "normal" }, dead)));
  const removeDead = async () => {
    if (dead.length) {
      await d.db.from("push_subscriptions").delete().in("endpoint", [...new Set(dead)]);
      log.removed = new Set(dead).size;
    }
  };
  if (!users.length) { await removeDead(); return log; }

  // Scoreboards: today in US Eastern (ESPN's day), plus the day after in the start-soon window,
  // plus yesterday overnight so late games still finish.
  const leagues = [...new Set(users.flatMap(u => [...u.leagues, ...(u.players ?? []).map(p => p.league)]))].filter(l => LEAGUES[l]);
  const et = (ms: number) => localParts("America/New_York", ms);
  const nowEt = et(d.now);
  const dates = new Set([nowEt.ymd, et(d.now + 3 * 3600e3).ymd]);
  if (nowEt.hour < 6) dates.add(et(d.now - 24 * 3600e3).ymd);
  const boards = new Map<string, Game[]>();     // "league|yyyymmdd" -> games
  const copies: { key: string; value: string }[] = [];   // ESPN copies for the backup feeds (see BACKUP)
  const board = async (lg: string, ymd: string) => {
    const k = `${lg}|${ymd}`;
    if (!boards.has(k)) {
      const L = LEAGUES[lg];
      const url = `${ESPN}/${L.path}/scoreboard?` + new URLSearchParams({ ...(L.params ?? {}), dates: ymd });
      try {
        const games = parseScoreboard(await d.fetchJSON(url), lg);
        // Lower divisions (FCS college football): only games someone's favorite plays in, added to the league's list.
        for (const grp of EXTRA_GROUPS[lg] ?? []) {
          try {
            const more = parseScoreboard(await d.fetchJSON(`${ESPN}/${L.path}/scoreboard?` + new URLSearchParams({ groups: grp, limit: "300", dates: ymd })), lg);
            const have = new Set(games.map(g => g.key));
            games.push(...more.filter(g => !have.has(g.key) && users.some(u => follows(u, g))));
          } catch (err) { log.errors.push(`${lg} group ${grp} ${ymd}: ${err}`); }
        }
        boards.set(k, games);
        if (BACKUP[lg] && games.length && new Date(d.now).getUTCMinutes() % 10 === 0)
          copies.push({ key: `espn:${k}`, value: JSON.stringify(games.map(({ plays: _p, summary: _s, ...g }) => g)) });
      } catch (err) {
        if (!BACKUP[lg]) { log.errors.push(`${lg} ${ymd}: ${err}`); boards.set(k, []); return boards.get(k)!; }
        // ESPN failed: use the league's own feed.
        try {
          const saved = (await seenGet(d, [`espn:${k}`])).get(`espn:${k}`);
          const games = await backupBoard(d, lg, ymd, saved ? JSON.parse(saved) : []);
          boards.set(k, games);
          log.backup.push(`${L.name} ${ymd}: ESPN failed (${String(err).slice(0, 120)}); used ${BACKUP[lg]} for ${games.length} game${games.length === 1 ? "" : "s"}`);
        } catch (err2) {
          log.errors.push(`${lg} ${ymd}: ${err}; backup ${BACKUP[lg]} also failed: ${err2}`);
          boards.set(k, []);
        }
      }
    }
    return boards.get(k)!;
  };
  const games = new Map<string, Game>();
  for (const lg of leagues) for (const ymd of dates) for (const g of await board(lg, ymd)) games.set(g.key, g);
  // Only games someone follows.
  const watched = [...games.values()].filter(g => users.some(u => follows(u, g) || followsPlayerIn(u, g)));
  log.games = watched.length;

  // Last time's state (also says which finished games already had their followed-player check).
  const prevStates = new Map<string, GameState>();
  if (watched.length) {
    const { data } = await d.db.from("notify_games").select("game_key,state").in("game_key", watched.map(g => g.key));
    for (const r of (data ?? []) as any[]) prevStates.set(r.game_key, r.state);
  }
  const prevPl = new Set([...prevStates].filter(([, st]) => st?.pl || !st?.state || st.state === "post").map(([k]) => k));
  for (const g of watched) if (!prevStates.has(g.key)) prevPl.add(g.key);   // never seen: no old news
  // Game summaries (play-by-play, highlight clips, box score) for live games someone wants big plays,
  // milestones or highlights for, and for a few hours after the final (highlights keep coming).
  const minute = new Date(d.now).getUTCMinutes();
  for (const g of watched) {
    const fans = users.filter(u => follows(u, g));
    if (g.src) continue;   // from a backup feed: ESPN is down, so skip the extras for now
    const playerFans = users.filter(u => followsPlayerIn(u, g));
    const live = g.state === "in" && (fans.some(u => u.notify_big_plays || u.notify_milestones || u.notify_highlights) || playerFans.some(u => u.notify_milestones));
    const after = g.state === "post" && d.now - g.start < 8 * 3600e3 && minute % 5 === 0 && fans.some(u => u.notify_highlights);
    const plCheck = g.state === "post" && playerFans.length > 0 && !prevPl.has(g.key);   // followed players: one look after the final
    if (!live && !after && !plCheck) continue;
    try {
      g.summary = await d.fetchJSON(`${ESPN}/${LEAGUES[g.league].path}/summary?event=${g.id}`);
      if (live) g.plays = parsePlays(g.summary);
    } catch (err) { log.errors.push(`summary ${g.key}: ${err}`); }
  }


  // Work out alerts.
  const outbox: { user: User; alert: Alert }[] = [];
  const newStates: { game_key: string; state: GameState; updated_at: string }[] = [];
  for (const g of watched) {
    const prev = prevStates.get(g.key);
    const { alerts, next } = gameEvents(g, prev);
    alerts.push(...summaryEvents(g, prev, next));
    const followed = new Map<string, Player>();
    for (const u of users) for (const p of u.players ?? []) if (p.league === g.league && (p.team_id === g.home.id || p.team_id === g.away.id)) followed.set(p.id, p);
    alerts.push(...playerAlerts(g, prev, next, [...followed.values()]));
    const st = startAlerts(g, users, prev, d.now);
    next.startSent = st.sentTo;
    for (const a of [...alerts, ...st.alerts]) {
      for (const u of users) {
        if (a.onlyUser && a.onlyUser !== u.id) continue;
        if (a.kind === "title") { if (favSide(u, g)?.id === a.champ && u.notify_final) outbox.push({ user: u, alert: a }); continue; }
        if (a.kind === "player") { if ((u.players ?? []).some(p => p.id === a.pid && p.league === g.league)) outbox.push({ user: u, alert: a }); continue; }
        const fanOfPlayer = a.kind === "milestone" && a.who && u.notify_milestones && (u.players ?? []).some(p => p.league === g.league && p.name === a.who);
        if ((follows(u, g) && wants(u, a)) || fanOfPlayer) { if (!outbox.some(o => o.user === u && o.alert === a)) outbox.push({ user: u, alert: a }); }
      }
    }
    newStates.push({ game_key: g.key, state: next, updated_at: new Date(d.now).toISOString() });
  }

  // Morning summaries.
  const digestRows: { user_id: string; day: string }[] = [];
  const due = users.filter(u => u.notify_digest && localParts(u.timezone, d.now).hour === u.notify_digest_hour);
  if (due.length) {
    const { data: done } = await d.db.from("notify_digests").select("user_id,day")
      .in("user_id", due.map(u => u.id)).in("day", [...new Set(due.map(u => localParts(u.timezone, d.now).date))]);
    const already = new Set((done ?? []).map((r: any) => `${r.user_id}|${r.day}`));
    for (const u of due) {
      const today = localParts(u.timezone, d.now), yday = localParts(u.timezone, d.now - 24 * 3600e3);
      if (already.has(`${u.id}|${today.date}`)) continue;
      const yGames: Game[] = [], tGames: Game[] = [];
      for (const lg of u.leagues.filter(l => LEAGUES[l])) { yGames.push(...await board(lg, yday.ymd)); tGames.push(...await board(lg, today.ymd)); }
      const msg = digestFor(u, yGames, tGames);
      digestRows.push({ user_id: u.id, day: today.date });
      if (msg) outbox.push({ user: u, alert: { kind: "digest", game: null, title: msg.title, body: msg.body, tag: `digest-${today.date}` } });
      log.digests++;
    }
  }

  // Send. One person can have several phones.
  // Time-sensitive alerts expire if the phone is off; finals and summaries wait longer.
  // Golf, racing, UFC; and the slower checks: news (every 10 min), schedules & tickets (hourly), standings (every 2 h).
  const extra = async (name: string, fn: () => Promise<void>) => { try { await fn(); } catch (err) { log.errors.push(`${name}: ${err}`); } };
  await extra("events", () => eventsRun(d, users, outbox, log));
  if (minute % 10 === 3) await extra("news", () => newsRun(d, users, outbox, log));
  if (minute === 17) await extra("schedule", () => scheduleRun(d, users, outbox, log));
  if (minute === 23 && new Date(d.now).getUTCHours() % 2 === 0) await extra("standings", () => standingsRun(d, users, outbox, log));

  const kinds: Record<string, number> = {};   // alerts per type, for the Admin page
  if (chatOutbox.length) kinds.chat = chatOutbox.length;
  for (const { alert } of outbox) kinds[alert.kind] = (kinds[alert.kind] ?? 0) + 1;
  const sendable = outbox.filter(({ user, alert }) => QUIET_OK.has(alert.kind) || alert.result || !hushed(user.id));
  log.quiet = (log.quiet ?? 0) + outbox.length - sendable.length;
  await Promise.all(sendable.map(({ user, alert }) => sendTo(user.id,
    { title: alert.title, body: alert.body, tag: alert.tag, url: alert.url || alertUrl(d.appUrl, alert) },
    { TTL: ["start", "score", "close", "period", "drama"].includes(alert.kind) ? 1800 : 6 * 3600,
      urgency: ["news", "standings", "tickets", "schedule"].includes(alert.kind) ? "normal" : "high", topic: alert.topic }, dead)));

  // Save.
  if (newStates.length) {
    const { error } = await d.db.from("notify_games").upsert(newStates);
    if (error) log.errors.push("saving state: " + error.message);
  }
  if (digestRows.length) {
    const { error } = await d.db.from("notify_digests").upsert(digestRows);
    if (error) log.errors.push("saving digests: " + error.message);
  }
  await removeDead();
  // Delivery receipts: count what each phone was sent; flag phones that keep getting alerts but show none.
  if (sentEps.length) {
    const { data: flagged, error } = await d.db.rpc("push_mark_sent", { eps: sentEps });
    if (error) log.errors.push("receipts: " + error.message); else log.flagged = Number(flagged) || 0;
  }
  if (copies.length) await seenSet(d, copies);
  if (Object.keys(kinds).length) {
    try { await d.db.rpc("bump_notify_stats", { d: localParts("America/Chicago", d.now).date, counts: kinds }); } catch { /* stats are optional */ }
  }
  // Daily email: start it at 7:45 AM Central; if it hasn't gone out, again every 15 minutes until 8:45; then not that day.
  try { const e = await dailyEmailRun(d); if (e) log.email = e; } catch (err) { log.errors.push("email: " + err); }
  // Once a day (4:07 AM Central): each league's season dates as ESPN posts them, for Pick'em seasons.
  if (new Date(d.now).getUTCMinutes() === 7 && new Date(d.now).getUTCHours() === 10) {
    try { log.seasons = await seasonsRun(d); } catch (err) { log.errors.push("seasons: " + err); }
  }
  // Tidy up old bookkeeping now and then.
  if (new Date(d.now).getUTCMinutes() === 7) {
    await d.db.from("notify_games").delete().lt("updated_at", new Date(d.now - 3 * 24 * 3600e3).toISOString());
    await d.db.from("notify_digests").delete().lt("day", new Date(d.now - 7 * 24 * 3600e3).toISOString().slice(0, 10));
    await d.db.from("notify_seen").delete().lt("at", new Date(d.now - 60 * 24 * 3600e3).toISOString());
  }
  return log;
}

// Where tapping an alert goes: a game's own page for game alerts, otherwise the Games tab.
export function alertUrl(appUrl: string, alert: { game?: { key?: string } | null }): string {
  if (!appUrl) return "/";
  const key = alert.game?.key ?? "";
  return /^[a-z]{2,6}:\d{1,14}$/.test(key) ? `${appUrl}#game/${key}` : `${appUrl}#games`;
}

// ---- helpers for the slower checks
type Out = { user: User; alert: Alert }[];
// ---- Daily email (GitHub Actions workflow in BrockStien/Sports-Email). GitHub's own schedule runs hours late, so this
// starts it: 7:45 AM Central, then 8:00, 8:15, 8:30, 8:45 if it still hasn't gone out. After 8:45 there's no email that day
// (Brock's rule); at 9:00 the admins get a note that it didn't go out. Started with only_if_unsent=true: the workflow skips
// if today's email already went out, and skips after 8:50 AM Central. Needs GITHUB_DISPATCH_TOKEN (Actions on that one repo).
export const EMAIL_TRIES = [465, 480, 495, 510, 525];   // minutes after midnight, Central
export function centralClock(t: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(t)).map(x => [x.type, x.value]));
  const mins = +p.hour * 60 + +p.minute;
  return { day: `${p.year}-${p.month}-${p.day}`, mins, midnight: t - mins * 60e3 - (t % 60e3) };
}
async function dailyEmailRun(d: Deps): Promise<string | null> {
  const c = centralClock(d.now);
  const tryNow = EMAIL_TRIES.includes(c.mins), giveUp = c.mins === 540;
  if (!tryNow && !giveUp) return null;
  const { data: sent } = await d.db.from("audit_log").select("at").eq("source", "email").eq("level", "ok").gte("at", new Date(c.midnight).toISOString()).limit(1);
  if ((sent ?? []).length) return null;   // already out today
  if (giveUp) {
    await d.db.from("audit_log").insert({ source: "email", level: "error", title: "Daily email didn't go out today",
      detail: "It was tried at 7:45 AM and every 15 minutes until 8:45 AM Central without going out, so there's no email today (the rule is: none after 8:45)." });
    return "gave up";
  }
  const token = Deno.env.get("GITHUB_DISPATCH_TOKEN");
  if (!token) return "no GITHUB_DISPATCH_TOKEN";
  const r = await (d.fetch ?? fetch)("https://api.github.com/repos/BrockStien/Sports-Email/actions/workflows/daily-sports-email.yml/dispatches", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "sports-digest-watcher" },
    body: JSON.stringify({ ref: "main", inputs: { only_if_unsent: "true" } }),
  });
  if (r.status !== 204) {
    await d.db.from("audit_log").insert({ source: "email", level: "warn", title: "Couldn't start the daily email", detail: `GitHub said ${r.status} at ${Math.floor(c.mins / 60)}:${String(c.mins % 60).padStart(2, "0")} Central. Trying again in 15 minutes (until 8:45).` });
    return `start failed ${r.status}`;
  }
  return `started (try ${EMAIL_TRIES.indexOf(c.mins) + 1} of ${EMAIL_TRIES.length})`;
}

// ---- Season dates (table league_seasons; the Pick'em leaderboards count each pick in its league's season)
export const SEASON_PATHS: Record<string, string> = { nfl: "football/nfl", cfb: "football/college-football", nba: "basketball/nba",
  cbb: "basketball/mens-college-basketball", nhl: "hockey/nhl", mlb: "baseball/mlb", wnba: "basketball/wnba", chk: "hockey/mens-college-hockey" };
// The season a scoreboard belongs to: ESPN's year and its start and end (preseason through the finals).
export function parseSeason(league: string, j: any): { league: string; year: number; starts_at: string; ends_at: string } | null {
  const s = j?.leagues?.[0]?.season, y = Number(s?.year);
  const a = Date.parse(s?.startDate ?? ""), b = Date.parse(s?.endDate ?? "");
  if (!Number.isInteger(y) || y < 2000 || !(a < b) || b - a > 400 * 864e5) return null;   // odd data: keep what's on file
  return { league, year: y, starts_at: new Date(a).toISOString(), ends_at: new Date(b).toISOString() };
}
// Season starts on file, by league (for the same rule as the database's league_season_start).
async function seasonStarts(d: Deps): Promise<Map<string, number[]>> {
  const { data } = await d.db.from("league_seasons").select("league,starts_at");
  const m = new Map<string, number[]>();
  for (const r of (data ?? []) as any[]) m.set(r.league, [...(m.get(r.league) ?? []), Date.parse(r.starts_at)]);
  for (const v of m.values()) v.sort((a, b) => a - b);
  return m;
}
// Start of the season a moment falls in: the latest start on file at or before it; earlier than everything on file,
// step back a year at a time; nothing on file, Feb 1 (MLB, WNBA) or Aug 1 (the rest), Central time.
export function seasonStartOf(starts: Map<string, number[]>, league: string, t: number): number {
  const v = starts.get(league) ?? [];
  const at = v.filter(x => x <= t);
  if (at.length) return at[at.length - 1];
  if (v.length) { const s = new Date(v[0]); while (+s > t) s.setUTCFullYear(s.getUTCFullYear() - 1); return +s; }
  const p = localParts("America/Chicago", t), m = ["mlb", "wnba"].includes(league) ? 2 : 8;
  const y = +p.date.slice(0, 4) - (+p.date.slice(5, 7) < m ? 1 : 0);
  return Date.parse(`${y}-${String(m).padStart(2, "0")}-01T06:00:00Z`);
}
async function seasonsRun(d: Deps): Promise<number> {
  const rows = (await Promise.all(Object.entries(SEASON_PATHS).map(([lg, path]) =>
    d.fetchJSON(`${ESPN}/${path}/scoreboard`).then(j => parseSeason(lg, j)).catch(() => null)))).filter(Boolean) as any[];
  if (rows.length) {
    const { error } = await d.db.from("league_seasons").upsert(rows.map(r => ({ ...r, updated_at: new Date(d.now).toISOString() })));
    if (error) throw new Error(error.message);
  }
  return rows.length;
}

async function seenGet(d: Deps, keys: string[]): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  for (let i = 0; i < keys.length; i += 200) {
    const { data } = await d.db.from("notify_seen").select("key,value").in("key", keys.slice(i, i + 200));
    for (const r of (data ?? []) as any[]) m.set(r.key, r.value);
  }
  return m;
}
async function seenSet(d: Deps, rows: { key: string; value: string }[]) {
  if (rows.length) await d.db.from("notify_seen").upsert(rows.map(r => ({ ...r, at: new Date(d.now).toISOString() })));
}
// Favorite teams -> ESPN ids, using the app's own "teams" function (same lists as My Teams).
async function myTeams(d: Deps, users: User[], want: (u: User) => boolean) {
  const out: { league: string; id: string; name: string; users: User[] }[] = [];
  const base = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
  const leagues = [...new Set(users.filter(want).flatMap(u => u.leagues))].filter(l => LEAGUES[l]);
  for (const lg of leagues) {
    let list: any[] = [];
    try { list = (await d.fetchJSON(`${base}/functions/v1/teams?league=${lg}`)).teams ?? []; } catch { continue; }
    for (const t of list) {
      const names = [t.name, t.nick, t.short, t.abbr].filter(Boolean).map((x: string) => x.toLowerCase());
      const fans = users.filter(u => want(u) && u.leagues.includes(lg) && names.some(n => u.favs.has(n)));
      if (fans.length) out.push({ league: lg, id: String(t.id), name: t.name, users: fans });
    }
  }
  return out;
}
const dayTime = (ms: number, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(ms));

async function eventsRun(d: Deps, users: User[], out: Out, log: any) {
  const leagues = [...new Set(users.filter(u => u.notify_events).flatMap(u => u.leagues))].filter(l => EVENT_LEAGUES[l]);
  for (const lg of leagues) {
    let data: any;
    try { data = await d.fetchJSON(`${ESPN}/${EVENT_LEAGUES[lg].path}/scoreboard`); }
    catch (err) { log.errors?.push?.(`${lg}: ${err}`); continue; }
    const evs = (data.events ?? []) as any[];
    if (!evs.length) continue;
    const keys = evs.map(e => `${lg}:${e.id}`);
    const { data: rows } = await d.db.from("notify_games").select("game_key,state").in("game_key", keys);
    const prev = new Map(((rows ?? []) as any[]).map(r => [r.game_key, r.state]));
    const saves: any[] = [];
    for (const ev of evs) {
      const { sends, next } = eventAlerts(lg, ev, prev.get(`${lg}:${ev.id}`), users);
      out.push(...sends);
      saves.push({ game_key: `${lg}:${ev.id}`, state: next, updated_at: new Date(d.now).toISOString() });
    }
    await d.db.from("notify_games").upsert(saves);
  }
}

async function newsRun(d: Deps, users: User[], out: Out, log: any) {
  const fans = users.filter(u => u.notify_news);
  const leagues = [...new Set(fans.flatMap(u => u.leagues))].filter(l => LEAGUES[l]);
  for (const lg of leagues) {
    let data: any;
    try { data = await d.fetchJSON(`${ESPN}/${LEAGUES[lg].path}/news?limit=50`); }
    catch (err) { log.errors?.push?.(`news ${lg}: ${err}`); continue; }
    const fresh = ((data.articles ?? []) as any[]).filter(a => a.id && Date.parse(a.published ?? "") > d.now - 12 * 3600e3);
    if (!fresh.length) continue;
    const seen = await seenGet(d, fresh.map(a => `news:${a.id}`));
    const rows: { key: string; value: string }[] = [];
    for (const a of fresh) {
      const already = new Set((seen.get(`news:${a.id}`) ?? "").split(",").filter(Boolean));
      let changed = false;
      for (const u of fans.filter(x => x.leagues.includes(lg) && !already.has(x.id))) {
        const team = newsFor(a, u.favs);
        if (!team) continue;
        already.add(u.id); changed = true;
        out.push({ user: u, alert: { kind: "news", game: null, tag: `news-${a.id}`, url: a.links?.web?.href,
          title: `📰 ${team}: ${String(a.headline).slice(0, 100)}`, body: String(a.description ?? "").slice(0, 160) } });
      }
      if (changed || !seen.has(`news:${a.id}`)) rows.push({ key: `news:${a.id}`, value: [...already].join(",") });
    }
    await seenSet(d, rows);
  }
}

async function scheduleRun(d: Deps, users: User[], out: Out, log: any) {
  const teams = await myTeams(d, users, u => !!(u.notify_schedule || u.notify_tickets));
  for (const t of teams) {
    let data: any;
    try { data = await d.fetchJSON(`${ESPN}/${LEAGUES[t.league].path}/teams/${t.id}/schedule`); }
    catch (err) { log.errors?.push?.(`schedule ${t.league}:${t.id}: ${err}`); continue; }   // one team failing doesn't stop the rest
    const evs = ((data.events ?? []) as any[]).filter(e => { const ms = Date.parse(e.date); return ms > d.now && ms < d.now + 45 * 24 * 3600e3; });
    const keys = evs.flatMap(e => [`sched:${t.league}:${e.id}`, ...t.users.map(u => `tix:${t.league}:${e.id}:${u.id}`)]);
    const seen = await seenGet(d, keys);
    const rows: { key: string; value: string }[] = [];
    for (const e of evs) {
      const comp = (e.competitions ?? [])[0] ?? {};
      const cs = comp.competitors ?? [];
      const home = cs.find((c: any) => c.homeAway === "home")?.team ?? {}, away = cs.find((c: any) => c.homeAway === "away")?.team ?? {};
      const title = `${away.shortDisplayName ?? away.displayName ?? "?"} @ ${home.shortDisplayName ?? home.displayName ?? "?"}`;
      const status = comp.status?.type?.name ?? "";
      const val = `${Date.parse(e.date)}|${status}`;
      const k = `sched:${t.league}:${e.id}`;
      const old = seen.get(k);
      if (old !== val) {
        rows.push({ key: k, value: val });
        if (old) {
          const [oldMs, oldStatus] = old.split("|");
          const moved = Math.abs(Number(oldMs) - Date.parse(e.date)) >= 10 * 60e3;
          const off = /POSTPONED|CANCELED|SUSPENDED/.test(status) && status !== oldStatus;
          for (const u of t.users.filter(x => x.notify_schedule)) {
            if (off) out.push({ user: u, alert: { kind: "schedule", game: null, tag: `sched-${e.id}`, title: `🗓️ ${status.includes("CANCEL") ? "Canceled" : "Postponed"}: ${title}`, body: `Was ${dayTime(Number(oldMs), u.timezone)}` } });
            else if (moved) out.push({ user: u, alert: { kind: "schedule", game: null, tag: `sched-${e.id}`, title: `🗓️ Time change: ${title}`, body: `Now ${dayTime(Date.parse(e.date), u.timezone)} (was ${dayTime(Number(oldMs), u.timezone)})` } });
          }
        }
      }
      // Ticket price drop
      const tk = (comp.tickets ?? [])[0];
      const price = tk ? Number(tk.startingPrice ?? (String(tk.summary ?? "").match(/\$\s?([\d,]+)/)?.[1] ?? "").replace(/,/g, "")) : NaN;
      const link = tk?.links?.find((l: any) => l.href)?.href;
      if (!Number.isFinite(price) || price <= 0) continue;
      for (const u of t.users.filter(x => x.notify_tickets)) {
        const tk2 = `tix:${t.league}:${e.id}:${u.id}`;
        const last = Number(seen.get(tk2) ?? "0");
        if (price <= (u.notify_ticket_price ?? 75) && (!last || price <= last * 0.8)) {
          rows.push({ key: tk2, value: String(price) });
          out.push({ user: u, alert: { kind: "tickets", game: null, tag: `tix-${e.id}`, url: link,
            title: `🎟️ Tickets from $${Math.round(price)}: ${title}`, body: `${dayTime(Date.parse(e.date), u.timezone)} · tap to see seats` } });
        }
      }
    }
    await seenSet(d, rows);
  }
}

async function standingsRun(d: Deps, users: User[], out: Out, log: any) {
  const fans = users.filter(u => u.notify_standings);
  if (!fans.length) return;
  const teams = await myTeams(d, users, u => !!u.notify_standings);
  const rows: { key: string; value: string }[] = [];
  // Pro leagues: clinched / eliminated, and moving into first place in the division.
  for (const lg of [...new Set(teams.map(t => t.league))].filter(l => ["nfl", "nba", "nhl", "mlb"].includes(l))) {
    let data: any;
    try { data = await d.fetchJSON(`https://site.api.espn.com/apis/v2/sports/${LEAGUES[lg].path}/standings?level=3`); }
    catch (err) { log.errors?.push?.(`standings ${lg}: ${err}`); continue; }
    const mine = teams.filter(t => t.league === lg);
    const seen = await seenGet(d, mine.map(t => `stand:${lg}:${t.id}`));
    for (const conf of data.children ?? []) for (const div of conf.children ?? []) {
      const entries = (div.standings?.entries ?? []).map((e: any) => {
        const st: Record<string, any> = {};
        for (const x of e.stats ?? []) if (x.type && st[x.type] == null) st[x.type] = x;
        return { id: String(e.team?.id ?? ""), st };
      }).sort((a: any, b: any) => lg === "nhl" ? (b.st.points?.value ?? 0) - (a.st.points?.value ?? 0) : (b.st.winpercent?.value ?? 0) - (a.st.winpercent?.value ?? 0));
      entries.forEach((e: any, i: number) => {
        const t = mine.find(x => x.id === e.id);
        if (!t) return;
        const clinch = String(e.st.clincher?.displayValue ?? "").trim().toLowerCase();
        const val = JSON.stringify({ c: CLINCH[clinch] ? clinch : "", f: i === 0 });
        const k = `stand:${lg}:${t.id}`;
        const old = seen.get(k);
        if (old === val) return;
        rows.push({ key: k, value: val });
        if (!old) return;
        const o = JSON.parse(old), n = JSON.parse(val);
        for (const u of t.users) {
          if (n.c && n.c !== o.c) out.push({ user: u, alert: { kind: "standings", game: null, tag: `stand-${t.id}`, title: `${n.c === "e" ? "😞" : "🎉"} ${t.name} ${CLINCH[n.c]}`, body: String(div.name ?? "") } });
          else if (n.f && !o.f) out.push({ user: u, alert: { kind: "standings", game: null, tag: `stand-${t.id}`, title: `📈 ${t.name} move into 1st place`, body: String(div.name ?? "") } });
        }
      });
    }
  }
  // College: the new AP Top 25 (college hockey: the USCHO Top 20).
  for (const lg of [...new Set(teams.map(t => t.league))].filter(l => l === "cfb" || l === "cbb" || l === "chk")) {
    let data: any;
    try { data = await d.fetchJSON(`${ESPN}/${LEAGUES[lg].path}/rankings`); }
    catch (err) { log.errors?.push?.(`rankings ${lg}: ${err}`); continue; }
    const POLL = lg === "chk" ? /^USCHO/i : /^AP/i, poll = lg === "chk" ? "USCHO" : "AP", top = lg === "chk" ? "Top 20" : "Top 25";
    const ap = (data.rankings ?? []).find((r: any) => POLL.test(r.name ?? r.shortName ?? ""));
    if (!ap) continue;
    const pollKey = `apdate:${lg}`, pollDate = String(ap.date ?? ap.headline ?? "");
    const mine = teams.filter(t => t.league === lg);
    const seen = await seenGet(d, [pollKey, ...mine.map(t => `ap:${lg}:${t.id}`)]);
    if (seen.get(pollKey) === pollDate) continue;
    rows.push({ key: pollKey, value: pollDate });
    for (const t of mine) {
      const r = (ap.ranks ?? []).find((x: any) => String(x.team?.id) === t.id);
      const now = r ? String(r.current) : "NR";
      const k = `ap:${lg}:${t.id}`, old = seen.get(k);
      rows.push({ key: k, value: now });
      if (!old || old === now) continue;
      const title = now === "NR" ? `📊 ${t.name} drop out of the ${poll} ${top}` : old === "NR" ? `📊 ${t.name} enter the ${poll} ${top} at #${now}`
        : `📊 ${t.name} are #${now} in the new ${poll} poll (${Number(now) < Number(old) ? "up" : "down"} from #${old})`;
      for (const u of t.users) out.push({ user: u, alert: { kind: "standings", game: null, tag: `ap-${t.id}`, title, body: LEAGUES[lg].name } });
    }
  }
  await seenSet(d, rows);
}

// ============================================================ web endpoint
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };

// "Send me a test alert" from My Teams: a signed-in person, their own phones only, at most once a minute.
export async function testAlert(db: any, token: string, appUrl: string, send: Deps["send"], now = Date.now()) {
  const { data: u, error } = await db.auth.getUser(token);
  if (error || !u?.user) return { status: 401, body: { error: "Please sign in again." } };
  const uid = u.user.id, key = `test:${uid}`;
  const { data: last } = await db.from("notify_meta").select("value").eq("key", key).maybeSingle();
  if (last && now - Number(last.value) < 60e3) return { status: 429, body: { error: "One test a minute. Try again shortly." } };
  await db.from("notify_meta").upsert({ key, value: String(now) });
  const { data: phones } = await db.from("push_subscriptions").select("endpoint,p256dh,auth").eq("user_id", uid);
  if (!phones?.length) return { status: 200, body: { sent: 0, phones: 0 } };
  const payload = JSON.stringify({ title: "🔔 Test alert from Sports Digest", body: "If you see this, alerts reach this phone.", tag: `test-${now}`, url: appUrl + "#games" });
  let sent = 0; const ok: string[] = [], dead: string[] = [];
  for (const ph of phones) {
    try { await send(ph, payload, { TTL: 600, urgency: "high" }); sent++; ok.push(ph.endpoint); }
    catch (err: any) { if (err?.statusCode === 404 || err?.statusCode === 410) dead.push(ph.endpoint); }
  }
  if (ok.length) await db.rpc("push_mark_sent", { eps: ok });
  if (dead.length) await db.from("push_subscriptions").delete().in("endpoint", dead);
  return { status: 200, body: { sent, phones: phones.length, removed: dead.length } };
}

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const secret = Deno.env.get("CRON_SECRET") ?? "";
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const isTest = req.method === "POST" && bearer && req.headers.get("x-cron-secret") === null && new URL(req.url).searchParams.get("test") === "1";
  if (!isTest && (!secret || req.headers.get("x-cron-secret") !== secret)) return new Response("Forbidden", { status: 403 });
  const pub = Deno.env.get("VAPID_PUBLIC_KEY"), priv = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!pub || !priv) return new Response("Missing VAPID keys", { status: 500 });
  webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") || "mailto:admin@example.com", pub, priv);
  // Supabase provides the service key automatically (classic name first, newer "secret keys" as a fallback).
  let key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!key) { try { key = Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"))[0] as string ?? ""; } catch { /* none */ } }
  if (!key) return new Response("No service key available", { status: 500 });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const sendPush: Deps["send"] = async (s, payload, opts) => {
    await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, opts);
  };
  if (isTest) {
    try {
      const r = await testAlert(db, bearer, (Deno.env.get("APP_URL") ?? "").replace(/\/?$/, "/"), sendPush);
      return Response.json(r.body, { status: r.status, headers: CORS });
    } catch (err) { return Response.json({ error: String(err) }, { status: 500, headers: CORS }); }
  }
  try {
    const log = await run({
      db, now: Date.now(), appUrl: (Deno.env.get("APP_URL") ?? "").replace(/\/?$/, "/"),
      fetchJSON: async (url) => {
        const r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": ESPN_UA }, signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      },
      send: sendPush,
    });
    return Response.json(log);
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}

if (!(globalThis as any).__SD_TEST__) Deno.serve(handler);
