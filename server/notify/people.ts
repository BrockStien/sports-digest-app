// Sports Digest alert checker: Who follows what: users, followed players, quiet hours.
// Part of the "notify" server function (entry: server/notify.ts).
import { Game, Team } from "./espn.ts";
import { localParts } from "./teamnews.ts";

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
// alerts: "big" (default) = only after a big game, "all" = a stat line after every game, "off" = follow without alerts.
export type Player = { league: string; id: string; name: string; team_id: string; team?: string; alerts?: "big" | "all" | "off" };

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
