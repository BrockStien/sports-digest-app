// Sports Digest alert checker: ESPN scoreboards, the NHL.com / MLB.com backup feeds, play-by-play parsing.
// Part of the "notify" server function (entry: server/notify.ts).
import { Deps } from "./run.ts";

// ============================================================ ESPN
export const ESPN = "https://site.api.espn.com/apis/site/v2/sports";
// ESPN turns away requests that don't look like they come from a browser.
export const ESPN_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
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

export const num = (v: unknown) => {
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
export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
export const norm = (s: string) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
// ESPN-style "11/7 - 7:00 PM EST" for games that haven't started.
export const preDetail = (ms: number) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `${p.month}/${p.day} - ${p.hour}:${p.minute} ${p.dayPeriod} ${p.timeZoneName}`;
};
export type BackupTeam = { nick: string; full: string; abbr: string; score: number; hits?: number | null };
export type BackupGame = { id: string; start: number; state: Game["state"]; statusName: string; detail: string; period: number; clock: string; postponed: boolean; tv: string; home: BackupTeam; away: BackupTeam };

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
