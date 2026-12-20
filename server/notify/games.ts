// Sports Digest alert checker: Game alerts: scores, big plays, close finishes, comebacks, overtime, upsets, finals.
// Part of the "notify" server function (entry: server/notify.ts).
import { Game, LEAGUES, Play } from "./espn.ts";
import { champGearUrl, titleWon } from "./players.ts";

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
  bigGame?: boolean;  // a followed player's post-game line: true when it was a big game (everyone following gets it)
 
  kind: "start" | "score" | "final" | "big" | "close" | "digest" | "highlight" | "milestone" | "drama" | "period"
      | "news" | "schedule" | "standings" | "tickets" | "event" | "player" | "title";
  game: Game | null; title: string; body: string; tag: string; topic?: string; onlyUser?: string; url?: string;
};

export const score = (g: Game) => `${g.away.name} ${g.away.score}, ${g.home.name} ${g.home.score}`;
export const clockSeconds = (c: string) => {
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
export const theTeam = (league: string) => ["cfb", "cbb", "chk"].includes(league) ? "" : "the ";
export const REGULATION: Record<string, number> = { nfl: 4, cfb: 4, nba: 4, cbb: 2, nhl: 3, chk: 3, mlb: 9 };
export const COMEBACK: Record<string, number> = { nfl: 10, cfb: 10, nba: 12, cbb: 10, nhl: 2, chk: 2, mlb: 3 };
export const MAX_DUNKS = 4;   // basketball big-play alerts per game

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
