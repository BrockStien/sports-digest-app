// Sports Digest alert checker: Pick'em: grading, chat posts (locked, upset, weekly winner), perfect weeks, weeks.
// Part of the "notify" server function (entry: server/notify.ts).
import { ESPN, LEAGUES, num } from "./espn.ts";
import { localParts } from "./teamnews.ts";
import { memberNames, postToGroup, postingGroups } from "./pickemgroup.ts";
import { Deps } from "./run.ts";
import { seenGet, seenSet } from "./checks.ts";

// ============================================================ pick'em grading
// Every 5 minutes: picks for games that started 2+ hours ago get checked against ESPN's final.
// A pick changed after the real start time counts as void (so nobody can pick after kickoff).
export function gradePick(pick: { team_id: string; updated_at: string }, game: { winner: string | null; tie: boolean; start: number }): "win" | "loss" | "push" | "void" {
  if (Date.parse(pick.updated_at) > game.start + 60e3) return "void";
  if (game.tie) return "push";
  return pick.team_id === game.winner ? "win" : "loss";
}
export async function pickemRun(d: Deps, log: any) {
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
export const NFL_POST: Record<number, string> = { 1: "Wild Card weekend", 2: "Divisional round", 3: "Championship weekend", 4: "Pro Bowl week", 5: "Super Bowl week" };
export function officialLabel(contest: string, type: number, week: number) {
  if (type === 3) return contest === "nfl" ? NFL_POST[week] ?? `Playoffs Week ${week}` : "Bowl season";
  return `${type === 1 ? "Preseason " : ""}Week ${week}`;
}
export const CONTEST_NAME: Record<string, string> = { nfl: "NFL", cfb: "College Football", nba: "NBA", wnba: "WNBA", nhl: "NHL", mlb: "MLB", cbb: "College Hoops", chk: "College Hockey", teams: "Our Teams" };
export const contestsOf = (pickem: any): string[] => [...((pickem ?? {}).leagues ?? []), ...(((pickem ?? {}).teams ?? []).length ? ["teams"] : [])];
export type PickRow = { group_id: string; user_id: string; contest?: string; league: string; event_id: string; team_id: string; team_name: string; matchup: string; starts_at: string; result?: string | null };
export type Post = { title: string; body: string; lines?: string[]; action: "picks" | "results" | "board"; kind: string; contest?: string };
// "🔒 Picks locked" -> "🔒 NFL picks locked" when we know which Pick'em it is.
export function forContest(post: Post | null, contest?: string): Post | null {
  if (!post || !contest || !CONTEST_NAME[contest]) return post;
  const name = CONTEST_NAME[contest];
  const title = post.kind === "lock" ? `🔒 ${name} picks locked` : post.kind === "upset" ? `🎯 ${name} upset alert` : post.title.replace(/^🏆 /, `🏆 ${name} · `);
  return { ...post, title, contest };
}
export const first = (n: string) => (n || "Someone").trim().split(/\s+/)[0];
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
export async function upsetPosts(d: Deps, ev: { league: string; event_id: string }, comp: any, graded: PickRow[]) {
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
export const evOff = (e: any) => /POSTPONED|CANCELED|CANCELLED/.test((e.competitions?.[0]?.status?.type ?? e.status?.type ?? {}).name ?? "");
export const evRanked = (e: any) => (e.competitions?.[0]?.competitors ?? []).some((c: any) => c?.curatedRank?.current && c.curatedRank.current <= 25);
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

export const chicagoDay = (ymd: string) => Date.parse(`${ymd}T12:00:00Z`);   // only for labels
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
