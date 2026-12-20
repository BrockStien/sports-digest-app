// Sports Digest alert checker: Highlights, player milestones, followed players' big games, champions.
// Part of the "notify" server function (entry: server/notify.ts).
import { Game, Team } from "./espn.ts";
import { Player } from "./people.ts";
import { Alert, GameState, score, theTeam } from "./games.ts";

// ============================================================ highlights & player milestones (from the game summary)
// Box score -> [{name, team, group, stats{LABEL: number}}]
export function boxPlayers(summary: any) {
  const out: { id: string; name: string; team: string; teamId: string; group: string; s: Record<string, number> }[] = [];
  for (const tp of summary?.boxscore?.players ?? []) {
    for (const grp of tp.statistics ?? []) {
      const labels: string[] = grp.labels ?? [];
      for (const a of grp.athletes ?? []) {
        const s: Record<string, number> = {};
        labels.forEach((l, i) => { const v = parseFloat(String((a.stats ?? [])[i] ?? "")); if (Number.isFinite(v)) s[l] = v; });
        out.push({ id: String(a.athlete?.id ?? ""), name: a.athlete?.displayName ?? "?", team: tp.team?.displayName ?? "", teamId: String(tp.team?.id ?? ""), group: String(grp.name ?? ""), s });
      }
    }
  }
  return out;
}

// Big individual games: [{key, text}] (each announced once per game).
export function milestonesFor(league: string, summary: any): { key: string; text: string }[] {
  const out: { key: string; text: string }[] = [];
  const add = (who: string, kind: string, text: string) => out.push({ key: `${who}|${kind}`, text });
  for (const p of boxPlayers(summary)) {
    const s = p.s, n = p.name;
    if (league === "nba" || league === "cbb") {
      const pts = league === "nba" ? 40 : 30;
      if ((s.PTS ?? 0) >= pts) add(n, `pts${pts}`, `${n} has ${s.PTS} points`);
      const tens = ["PTS", "REB", "AST", "STL", "BLK"].filter(k => (s[k] ?? 0) >= 10);
      if (tens.length >= 3) add(n, "td", `${n} has a triple-double (${tens.map(k => `${s[k]} ${k.toLowerCase()}`).join(", ")})`);
    } else if (league === "nhl") {
      if ((s.G ?? 0) >= 3 && p.group !== "goalies") add(n, "hat", `🎩 Hat trick for ${n}!`);
    } else if (league === "nfl" || league === "cfb") {
      const big = league === "nfl" ? { pass: 300, rush: 150, rec: 150 } : { pass: 350, rush: 175, rec: 175 };
      if (p.group === "passing" && (s.YDS ?? 0) >= big.pass) add(n, "pass", `${n} has ${s.YDS} passing yards`);
      if (p.group === "passing" && (s.TD ?? 0) >= 4) add(n, "ptd", `${n} has ${s.TD} touchdown passes`);
      if (p.group === "rushing" && (s.YDS ?? 0) >= big.rush) add(n, "rush", `${n} has ${s.YDS} rushing yards`);
      if (p.group === "receiving" && (s.YDS ?? 0) >= big.rec) add(n, "rec", `${n} has ${s.YDS} receiving yards`);
    } else if (league === "mlb") {
      // ESPN leaves baseball's batting / pitching groups unnamed: pitching rows have IP, batting rows have AB.
      if ((s.K ?? 0) >= 10 && "IP" in s) add(n, "k", `${n} has ${s.K} strikeouts`);
      if ((s.HR ?? 0) >= 2 && "AB" in s) add(n, "hr", `${n} has homered ${s.HR} times`);
    }
  }
  return out;
}

// ---- Titles. ESPN labels the deciding games: "Super Bowl LX", "Stanley Cup Final - Game 6" (with the series marked
// over), "NBA Finals", "World Series", "College Football Playoff National Championship", "FCS Championship",
// "SEC Championship" (college football conference title games), "Mountain West Championship - Final" (college
// basketball conference tournaments). Semifinals and earlier rounds have their own labels and don't count.
export function titleWon(g: Game): string | null {
  const n = (g.note ?? "").trim();
  if (g.state !== "post" || !n || g.home.score === g.away.score) return null;
  if (/semifinal|quarterfinal|first round|second round|round of|regional|sweet|elite|wild card|divisional/i.test(n)) return null;
  if (g.league === "nfl") return /^Super Bowl\b/i.test(n) ? "Super Bowl champions" : null;
  const series: Record<string, [RegExp, string]> = { nhl: [/^Stanley Cup Final\b/i, "Stanley Cup champions"], nba: [/^NBA Finals\b/i, "NBA champions"],
    wnba: [/^WNBA Finals\b/i, "WNBA champions"], mlb: [/^World Series\b/i, "World Series champions"] };
  if (series[g.league]) return series[g.league][0].test(n) && g.seriesDone ? series[g.league][1] : null;
  if (/National Championship/i.test(n)) return "national champions";
  if (g.league === "cfb") {
    if (/^FCS Championship$/i.test(n)) return "FCS national champions";
    const m = /^(.+?) Championship(?: Game)?$/i.exec(n);   // "SEC Championship", "Big Ten Championship"
    return m && !/bowl/i.test(m[1]) ? `${m[1]} champions` : null;
  }
  if (g.league === "chk" && /Frozen Four/i.test(n) && /Final|Championship/i.test(n)) return "national champions";
  if (g.league === "cbb" || g.league === "chk") {
    const m = /^(.+?) (?:Championship|Tournament) - Final$/i.exec(n);   // "Mountain West Championship - Final"
    return m ? `${m[1]} tournament champions` : null;
  }
  return null;
}
// Where champions gear is sold: the league's official shop for the team (pro), or a shopping search (college).
export function champGearUrl(league: string, w: Team, title: string): string {
  const slug = w.full.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const shop: Record<string, string> = { nhl: "https://shop.nhl.com/", nfl: "https://www.nflshop.com/", mlb: "https://www.mlbshop.com/", nba: "https://store.nba.com/", wnba: "https://store.wnba.com/" };
  if (shop[league]) return shop[league] + slug;
  return `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(`${w.full} ${title.replace(/ champions$/, "")} champions gear`)}`;
}

// ---- Followed players: a "big game" line once the game is final.
// NHL 2+ points (goalies: shutout or 40+ saves) · NBA 25+ points or a double-double (WNBA 20+, college 20+)
// NFL/college 100+ rushing or receiving yards, 300+ passing yards, or 2+ touchdowns (3+ passing)
// MLB a home run or 3+ hits (pitchers: 8+ strikeouts, or 6+ innings without an earned run)
export function bigGameLine(league: string, rows: { group: string; s: Record<string, number> }[]): string | null {
  if (!rows.length) return null;
  const n = (k: string, g?: RegExp) => rows.filter(r => !g || g.test(r.group)).reduce((a, r) => a + (r.s[k] ?? 0), 0);
  const pl = (x: number, one: string, many = one + "s") => `${x} ${x === 1 ? one : many}`;
  const mx = (k: string, f: (r: any) => boolean = () => true) => Math.max(0, ...rows.filter(f).map(r => r.s[k] ?? 0));
  if (league === "nhl") {
    // A skater can be listed twice (forwards and skaters): take each number once.
    const goalie = rows.some(r => "SV" in r.s);
    if (goalie) {
      const sv = mx("SV"), ga = mx("GA");
      return ga === 0 && sv > 0 ? `a shutout with ${pl(sv, "save")}` : sv >= 40 ? `${sv} saves` : null;
    }
    const g = mx("G"), a = mx("A");
    return g + a >= 2 ? [g ? pl(g, "goal") : "", a ? pl(a, "assist") : ""].filter(Boolean).join(", ") : null;
  }
  if (["nba", "wnba", "cbb"].includes(league)) {
    const pts = n("PTS"), reb = n("REB"), ast = n("AST"), stl = n("STL"), blk = n("BLK");
    const dd = [pts, reb, ast, stl, blk].filter(x => x >= 10).length >= 2;
    if (pts < (league === "nba" ? 25 : 20) && !dd) return null;
    return [`${pts} points`, reb >= 5 ? `${reb} rebounds` : "", ast >= 5 ? `${ast} assists` : "", stl >= 3 ? `${stl} steals` : "", blk >= 3 ? `${blk} blocks` : ""].filter(Boolean).join(", ");
  }
  if (league === "nfl" || league === "cfb") {
    const pyd = n("YDS", /pass/i), ptd = n("TD", /pass/i), ryd = n("YDS", /rush/i), rtd = n("TD", /rush/i), cyd = n("YDS", /receiv/i), ctd = n("TD", /receiv/i), rec = n("REC", /receiv/i);
    const big = pyd >= 300 || ptd >= 3 || ryd >= 100 || cyd >= 100 || rtd + ctd >= 2;
    if (!big) return null;
    return [pyd >= 100 ? `${pyd} passing yards${ptd ? `, ${pl(ptd, "TD pass", "TD passes")}` : ""}` : "",
      ryd >= 30 || rtd ? `${ryd} rushing yards${rtd ? ` and ${pl(rtd, "TD")}` : ""}` : "",
      cyd >= 30 || ctd ? `${pl(rec, "catch", "catches")} for ${cyd} yards${ctd ? ` and ${pl(ctd, "TD")}` : ""}` : ""].filter(Boolean).join(", ");
  }
  if (league === "mlb") {
    // Unnamed groups: pitching rows have IP, batting rows have AB.
    const pitch = rows.find(r => "IP" in r.s);
    if (pitch) {
      const k = pitch.s.K ?? 0, ip = pitch.s.IP ?? 0, er = pitch.s.ER ?? 0;
      if (k >= 8 || (ip >= 6 && er === 0)) return `${ip} innings, ${pl(k, "strikeout")}, ${pl(er, "earned run")}`;
    }
    const bat = rows.find(r => "AB" in r.s);
    if (bat) {
      const h = bat.s.H ?? 0, ab = bat.s.AB ?? 0, hr = bat.s.HR ?? 0, rbi = bat.s.RBI ?? 0;
      if (hr >= 1 || h >= 3) return [`${h}-for-${ab}`, hr ? pl(hr, "home run") : "", rbi ? `${rbi} RBI` : ""].filter(Boolean).join(", ");
    }
    return null;
  }
  return null;
}
// A plain line for any game the player was in (for "every game" followers): null if they didn't play.
export function gameLine(league: string, rows: { group: string; s: Record<string, number> }[]): string | null {
  if (!rows.length) return null;
  const n = (k: string, g?: RegExp) => rows.filter(r => !g || g.test(r.group)).reduce((a, r) => a + (r.s[k] ?? 0), 0);
  const mx = (k: string) => Math.max(0, ...rows.map(r => r.s[k] ?? 0));
  const pl = (x: number, one: string, many = one + "s") => `${x} ${x === 1 ? one : many}`;
  if (league === "nhl" || league === "chk") {
    if (rows.some(r => "SV" in r.s)) return `${pl(mx("SV"), "save")}, ${pl(mx("GA"), "goal")} allowed`;
    const g = mx("G"), a = mx("A"), sog = mx("S") || mx("SOG");
    return g || a ? [g ? pl(g, "goal") : "", a ? pl(a, "assist") : ""].filter(Boolean).join(", ") : `no points${sog ? `, ${pl(sog, "shot")}` : ""}`;
  }
  if (["nba", "wnba", "cbb"].includes(league)) {
    const pts = n("PTS"), reb = n("REB"), ast = n("AST");
    return `${pl(pts, "point")}, ${pl(reb, "rebound")}, ${pl(ast, "assist")}`;
  }
  if (league === "nfl" || league === "cfb") {
    const pyd = n("YDS", /pass/i), ryd = n("YDS", /rush/i), cyd = n("YDS", /receiv/i), rec = n("REC", /receiv/i), td = n("TD", /pass|rush|receiv/i);
    const bits = [pyd ? `${pyd} passing yards` : "", ryd ? `${ryd} rushing yards` : "", rec || cyd ? `${pl(rec, "catch", "catches")} for ${cyd} yards` : "", td ? pl(td, "TD") : ""].filter(Boolean);
    return bits.length ? bits.join(", ") : null;
  }
  if (league === "mlb") {
    const pitch = rows.find(r => "IP" in r.s);
    if (pitch) return `${pitch.s.IP ?? 0} innings, ${pl(pitch.s.K ?? 0, "strikeout")}, ${pl(pitch.s.ER ?? 0, "earned run")}`;
    const bat = rows.find(r => "AB" in r.s);
    if (bat) return [`${bat.s.H ?? 0}-for-${bat.s.AB ?? 0}`, bat.s.HR ? pl(bat.s.HR, "home run") : "", bat.s.RBI ? `${bat.s.RBI} RBI` : ""].filter(Boolean).join(", ");
  }
  return null;
}
// After the final: one alert per followed player who had a big game (or any game, for "every game" followers).
// Done once per game (state.pl).
export function playerAlerts(g: Game, prev: GameState | undefined, next: GameState, followed: Player[], everyGame: Set<string> = new Set()): Alert[] {
  if (g.state !== "post" || prev?.pl || !g.summary || !followed.length) return [];
  next.pl = true;
  if (!prev || prev.state === "post") return [];   // first look at an already-finished game: no old news
  const rows = boxPlayers(g.summary);
  const out: Alert[] = [];
  for (const p of followed) {
    const mine = rows.filter(r => r.id === p.id);
    const big = bigGameLine(g.league, mine);
    // "Every game" followers also get a plain stat line after games that weren't big (if the player played).
    const line = big ?? (everyGame.has(p.id) ? gameLine(g.league, mine) : null);
    if (!line) continue;
    const team = p.team_id === g.home.id ? g.home : g.away, opp = team === g.home ? g.away : g.home;
    const res = team.score > opp.score ? "win over" : team.score < opp.score ? "loss to" : "tie with";
    const last = p.name.split(" ").slice(1).join(" ") || p.name;
    out.push({ kind: "player", pid: p.id, game: g, bigGame: !!big, tag: `pl-${g.key}-${p.id}`, title: big ? `⭐ ${last} had a big game` : `⭐ ${last}'s game`,
      body: `${line[0].toUpperCase()}${line.slice(1)} in ${theTeam(g.league)}${team.name}' ${Math.max(team.score, opp.score)}–${Math.min(team.score, opp.score)} ${res} ${opp.full || opp.name}`.replace(/s' /, "s' ").replace(/([^s])' /, "$1's ") });
  }
  return out;
}

// New highlight clips and milestones since last time. The first time we see a game that's
// already under way, existing clips/milestones are just recorded (no flood of old alerts).
export function summaryEvents(g: Game, prev: GameState | undefined, next: GameState): Alert[] {
  const alerts: Alert[] = [];
  const sm = g.summary;
  if (!sm) return alerts;
  const quietStart = !prev || !prev.state || prev.state !== "pre";
  const matchup = `${g.away.name} @ ${g.home.name}`;
  // Highlights
  const vids = (sm.videos ?? []).filter((v: any) => v?.id && v?.links?.web?.href);
  const seenV = new Set(prev?.vids ?? []);
  const baseV = prev?.vids === undefined && quietStart;
  let sent = 0;
  for (const v of vids) {
    const id = String(v.id);
    if (seenV.has(id)) continue;
    seenV.add(id);
    if (baseV || sent >= 3) continue;
    sent++;
    const secs = Number(v.duration) || 0;
    alerts.push({ kind: "highlight", game: g, tag: `hl-${g.key}-${id}`, url: v.links.web.href,
      title: `🎬 ${String(v.headline ?? "New highlight").slice(0, 90)}`,
      body: `${matchup}${secs ? ` · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : ""} · tap to watch` });
  }
  next.vids = [...seenV].slice(-200);
  // Milestones
  const seenM = new Set(prev?.ms ?? []);
  const baseM = prev?.ms === undefined && quietStart;
  for (const m of milestonesFor(g.league, sm)) {
    if (seenM.has(m.key)) continue;
    seenM.add(m.key);
    if (baseM) continue;
    alerts.push({ kind: "milestone", game: g, tag: `ms-${g.key}-${m.key}`, title: `🔥 ${m.text}`, body: `${score(g)} · ${g.detail}`, who: m.key.split("|")[0] });
  }
  next.ms = [...seenM];
  return alerts;
}
