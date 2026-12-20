// Sports Digest alert checker: The every-minute run: loads users and games, builds and sends alerts, saves state.
// Part of the "notify" server function (entry: server/notify.ts).
import { BACKUP, ESPN, EXTRA_GROUPS, Game, LEAGUES, backupBoard, parsePlays, parseScoreboard } from "./espn.ts";
import { Player, QUIET_OK, User, favSide, follows, followsPlayerIn, isQuiet } from "./people.ts";
import { Alert, GameState, gameEvents } from "./games.ts";
import { playerAlerts, summaryEvents } from "./players.ts";
import { EVENT_LEAGUES } from "./events.ts";
import { digestFor, localParts, startAlerts, wants } from "./teamnews.ts";
import { chatRun } from "./chat.ts";
import { pickemRun } from "./pickem.ts";
import { remindRun, socialRun } from "./pickemgroup.ts";
import { dailyEmailRun } from "./email.ts";
import { seasonsRun } from "./seasons.ts";
import { eventsRun, newsRun, scheduleRun, seenGet, seenSet, standingsRun } from "./checks.ts";

// ============================================================ the run
export type Deps = {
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
      .map((p: any) => ({ league: String(p.league), id: String(p.id), name: String(p.name ?? ""), team_id: String(p.team_id), team: p.team,
                          alerts: p.alerts === "all" || p.alerts === "off" ? p.alerts : "big" as const })),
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
    const followed = new Map<string, Player>(), everyGame = new Set<string>();
    for (const u of users) for (const p of u.players ?? []) if (p.league === g.league && (p.team_id === g.home.id || p.team_id === g.away.id)) {
      if (p.alerts === "off") continue;
      if (!followed.has(p.id)) followed.set(p.id, p);
      if (p.alerts === "all") everyGame.add(p.id);
    }
    alerts.push(...playerAlerts(g, prev, next, [...followed.values()], everyGame));
    const st = startAlerts(g, users, prev, d.now);
    next.startSent = st.sentTo;
    for (const a of [...alerts, ...st.alerts]) {
      for (const u of users) {
        if (a.onlyUser && a.onlyUser !== u.id) continue;
        if (a.kind === "title") { if (favSide(u, g)?.id === a.champ && u.notify_final) outbox.push({ user: u, alert: a }); continue; }
        if (a.kind === "player") {
          // Big games go to everyone following the player (unless off); other games only to "every game" followers.
          const mine = (u.players ?? []).find(p => p.id === a.pid && p.league === g.league);
          if (mine && mine.alerts !== "off" && (a.bigGame !== false || mine.alerts === "all")) outbox.push({ user: u, alert: a });
          continue;
        }
        const fanOfPlayer = a.kind === "milestone" && a.who && u.notify_milestones && (u.players ?? []).some(p => p.league === g.league && p.name === a.who && p.alerts !== "off");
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
export type Out = { user: User; alert: Alert }[];
