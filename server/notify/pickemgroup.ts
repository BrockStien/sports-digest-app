// Sports Digest alert checker: Pick'em reminders, posting to groups, the weekly winner run.
// Part of the "notify" server function (entry: server/notify.ts).
import { ESPN, LEAGUES } from "./espn.ts";
import { CONTEST_NAME, OFFICIAL_RE, OFFICIAL_WEEKS, PickRow, Post, WeekRow, chicagoYmd, contestsOf, eligibleCalendar, eligibleFrom, first, forContest, joinNames, lockPost, officialLabel, perfectUsers, weekLabel, weekPost, weekStart } from "./pickem.ts";
import { Deps } from "./run.ts";
import { seasonStartOf, seasonStarts } from "./seasons.ts";
import { seenGet, seenSet } from "./checks.ts";

// ============================================================ pick'em reminders
// 30 minutes before the day's first game in each Pick'em, a phone alert to members (reminders on) who still
// have games to pick today. Checked every 5 minutes.
export type DayGame = { id: string; league: string; start: number; teams: string[] };
export function remindText(name: string, group: string, left: number, first: number, tz: string) {
  const at = new Intl.DateTimeFormat("en-US", { timeZone: tz || "America/Chicago", hour: "numeric", minute: "2-digit" }).format(new Date(first));
  return { title: `🏆 ${name} Pick'em · ${group}`, body: `You have ${left} game${left === 1 ? "" : "s"} to pick today. The first starts at ${at}.` };
}
export async function remindRun(d: Deps, phones: Map<string, any[]>, outbox: { userId: string; payload: any; ttl: number }[], log: any) {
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

export async function postingGroups(d: Deps, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { data } = await d.db.from("groups").select("id,pickem").in("id", ids);
  return new Set(((data ?? []) as any[]).filter(g => (g.pickem ?? {}).posts !== false).map(g => g.id));
}
export async function memberNames(d: Deps, gid: string): Promise<Map<string, string>> {
  const { data } = await d.db.from("group_members").select("user_id,display_name").eq("group_id", gid);
  return new Map(((data ?? []) as any[]).map(m => [m.user_id, m.display_name]));
}
export async function postToGroup(d: Deps, gid: string, post: Post) {
  const text = [post.title.replace(/^\S+\s/, "") + ": " + post.body, ...(post.lines ?? [])].join("\n");
  const { error } = await d.db.from("messages").insert({ group_id: gid, user_id: null, thread: "general", thread_title: "", body: text.slice(0, 1000),
    app: { kind: post.kind, title: post.title, body: post.body, lines: post.lines ?? [], action: post.action, contest: post.contest ?? null } });
  if (error) throw new Error(error.message);
}

export async function socialRun(d: Deps, log: any, outbox: { userId: string; payload: any; ttl: number }[] = []) {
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
