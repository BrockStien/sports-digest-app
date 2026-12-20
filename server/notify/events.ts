// Sports Digest alert checker: Golf, racing and UFC alerts (people, not teams).
// Part of the "notify" server function (entry: server/notify.ts).
import { User } from "./people.ts";
import { Alert } from "./games.ts";

// ============================================================ golf, racing, UFC (people, not teams)
export const EVENT_LEAGUES: Record<string, { path: string; kind: "golf" | "race" | "fight"; emoji: string }> = {
  pga: { path: "golf/pga", kind: "golf", emoji: "⛳" },
  f1: { path: "racing/f1", kind: "race", emoji: "🏁" },
  nascar: { path: "racing/nascar-premier", kind: "race", emoji: "🏁" },
  ufc: { path: "mma/ufc", kind: "fight", emoji: "🥊" },
};
export const personName = (c: any) => c?.athlete?.displayName ?? c?.athlete?.fullName ?? "";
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
