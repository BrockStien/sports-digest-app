// Sports Digest alert checker: Team news, start alerts, alert preferences and the morning summary.
// Part of the "notify" server function (entry: server/notify.ts).
import { Game, LEAGUES } from "./espn.ts";
import { User, favSide, follows } from "./people.ts";
import { Alert, GameState } from "./games.ts";

// ============================================================ team news, schedule changes, tickets, standings
export const NEWS_WORDS = /injur|ruled out|out for|surgery|\btorn\b|injured reserve|\bIR\b|placed on|activated|day-to-day|questionable|doubtful|trade[sd]?\b|acquire|\bsign(s|ed|ing)?\b|extension|releas|waive|suspend|fired|hires?\b|hired/i;
export function newsFor(article: any, favs: Set<string>): string | null {
  const teams = (article.categories ?? []).filter((c: any) => c.type === "team").map((c: any) => String(c.description ?? c.team?.description ?? ""));
  const team = teams.find((t: string) => favs.has(t.toLowerCase()));
  if (!team) return null;
  return NEWS_WORDS.test(`${article.headline ?? ""} ${article.description ?? ""}`) ? team : null;
}
export const CLINCH: Record<string, string> = { x: "clinched a playoff spot", y: "clinched the division", z: "clinched a first-round bye", "*": "clinched the top seed", e: "were eliminated from playoff contention" };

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
