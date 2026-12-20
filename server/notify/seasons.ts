// Sports Digest alert checker: Each league's season dates from ESPN (for Pick'em seasons).
// Part of the "notify" server function (entry: server/notify.ts).
import { ESPN } from "./espn.ts";
import { localParts } from "./teamnews.ts";
import { Deps } from "./run.ts";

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
export async function seasonStarts(d: Deps): Promise<Map<string, number[]>> {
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
export async function seasonsRun(d: Deps): Promise<number> {
  const rows = (await Promise.all(Object.entries(SEASON_PATHS).map(([lg, path]) =>
    d.fetchJSON(`${ESPN}/${path}/scoreboard`).then(j => parseSeason(lg, j)).catch(() => null)))).filter(Boolean) as any[];
  if (rows.length) {
    const { error } = await d.db.from("league_seasons").upsert(rows.map(r => ({ ...r, updated_at: new Date(d.now).toISOString() })));
    if (error) throw new Error(error.message);
  }
  return rows.length;
}
