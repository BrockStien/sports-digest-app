// Sports Digest alert checker: Slower checks: golf/racing/UFC events, team news, schedule changes, tickets, standings and polls.
// Part of the "notify" server function (entry: server/notify.ts).
import { ESPN, LEAGUES } from "./espn.ts";
import { User } from "./people.ts";
import { EVENT_LEAGUES, eventAlerts } from "./events.ts";
import { CLINCH, newsFor } from "./teamnews.ts";
import { Deps, Out } from "./run.ts";

export async function seenGet(d: Deps, keys: string[]): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  for (let i = 0; i < keys.length; i += 200) {
    const { data } = await d.db.from("notify_seen").select("key,value").in("key", keys.slice(i, i + 200));
    for (const r of (data ?? []) as any[]) m.set(r.key, r.value);
  }
  return m;
}
export async function seenSet(d: Deps, rows: { key: string; value: string }[]) {
  if (rows.length) await d.db.from("notify_seen").upsert(rows.map(r => ({ ...r, at: new Date(d.now).toISOString() })));
}
// Favorite teams -> ESPN ids, using the app's own "teams" function (same lists as My Teams).
export async function myTeams(d: Deps, users: User[], want: (u: User) => boolean) {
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
export const dayTime = (ms: number, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(ms));

export async function eventsRun(d: Deps, users: User[], out: Out, log: any) {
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

export async function newsRun(d: Deps, users: User[], out: Out, log: any) {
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

export async function scheduleRun(d: Deps, users: User[], out: Out, log: any) {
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

export async function standingsRun(d: Deps, users: User[], out: Out, log: any) {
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
