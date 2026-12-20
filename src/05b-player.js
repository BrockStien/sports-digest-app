// Player pages: tap a player's name (game stats, team roster) for bio, injury, season stats and recent games.
  // ------------------------------------------------------------ player pages
  // ESPN's athlete data: /athletes/{id} (bio, injuries) and /athletes/{id}/overview (stats, game log, latest note).
  // No photos: a jersey number in a team-colored circle stands in for one.
  const ATHLETE = "https://site.web.api.espn.com/apis/common/v3/sports";
  state.playerPages = {};
  function openPlayer(key, name = "") {
    const [league, id] = key.split(":");
    if (!LEAGUE[league] || !/^\d{1,12}$/.test(id || "")) return;
    const again = state.tab === "player";
    // Back button label: the game ("Falcons @ Vikings") or team you came from.
    let fromTitle = "Back";
    if (state.tab === "game" && state.gameView) {
      const cs = ((((state.gamePages[`${state.gameView.league}:${state.gameView.id}`] || {}).data || {}).header || {}).competitions || [{}])[0].competitors || [];
      const nm = h => { const t = (cs.find(c => c.homeAway === h) || {}).team || {}; return t.shortDisplayName || t.name || t.abbreviation || (t.displayName || "").split(" ").pop(); };
      fromTitle = nm("away") && nm("home") ? `${nm("away")} @ ${nm("home")}` : "Game";
    } else if (state.tab === "team" && state.teamView) fromTitle = ((((state.teamPages[`${state.teamView.league}:${state.teamView.id}`] || {}).data || {}).team || {}).short) || "Team";
    state.playerView = { league, id, name,
      from: again ? (state.playerView || {}).from : state.tab, fromTitle: again ? (state.playerView || {}).fromTitle : fromTitle,
      y: again ? (state.playerView || {}).y : window.scrollY, split: 0, allStats: false };
    state.tab = "player"; renderApp(); window.scrollTo(0, 0);
  }
  $app.addEventListener("click", e => {
    const p = e.target.closest("[data-player]");
    if (p) { e.preventDefault(); e.stopPropagation(); openPlayer(p.dataset.player, p.dataset.name || p.textContent.trim()); }
  }, true);
  // ---- Following players (any team): saved on your profile as favorite_players [{league, id, name, team_id, team}].
  // After each game, the alert checker sends a "big game" alert for them (see server/notify.ts bigGameLine).
  const myPlayers = () => (state.sub && Array.isArray(state.sub.favorite_players) ? state.sub.favorite_players : []);
  const followingPlayer = (league, id) => myPlayers().some(p => p.league === league && String(p.id) === String(id));
  async function setMyPlayers(list) {
    const prev = myPlayers();
    state.sub.favorite_players = list; if (state.draft) state.draft.favorite_players = list;
    const { error } = await sb.from("subscribers").update({ favorite_players: list }).eq("id", state.user.id);
    if (error) { state.sub.favorite_players = prev; if (state.draft) state.draft.favorite_players = prev; toast("Couldn't save that. Try again."); return false; }
    return true;
  }
  // p = { league, id, name, team_id?, team? }. Without a team id, look it up (ESPN's player data has the current team).
  async function toggleFollowPlayer(p) {
    const on = !followingPlayer(p.league, p.id);
    if (on && myPlayers().length >= 50) { toast("You can follow up to 50 players."); return null; }
    if (on && !p.team_id) {
      try {
        const a = (await getJSON(`${ATHLETE}/${LEAGUE[p.league].path}/athletes/${encodeURIComponent(p.id)}`)).athlete || {};
        p = { ...p, name: p.name || a.displayName || "", team_id: String((a.team || {}).id || ""), team: (a.team || {}).displayName || p.team || "" };
      } catch { /* follow anyway; the alert needs the team, so say so */ }
      if (!p.team_id) { toast("Couldn't find that player's team. Try again later."); return null; }
    }
    const list = on ? [...myPlayers(), { league: p.league, id: String(p.id), name: p.name, team_id: String(p.team_id), team: p.team || "" }]
      : myPlayers().filter(x => !(x.league === p.league && String(x.id) === String(p.id)));
    if (!(await setMyPlayers(list))) return null;
    // A player in a league you don't follow: turn that league on, so the player has a home in My Teams.
    let turned = "";
    const cur = (state.draft || state.sub).leagues || [];
    if (on && LEAGUE[p.league] && !cur.includes(p.league)) {
      const lg = LEAGUES.map(l => l.key).filter(x => x === p.league || cur.includes(x));
      const { error } = await sb.from("subscribers").update({ leagues: lg }).eq("id", state.user.id);
      if (!error) { state.sub.leagues = [...lg]; if (state.draft) state.draft.leagues = [...lg]; state.days = {}; state.sched = null; turned = LEAGUE[p.league].name; }
    }
    toast(on ? `⭐ Following ${p.name}${turned ? ` · turned on ${turned}` : ""}. You'll get an alert after a big game.` : `Stopped following ${p.name}`);
    document.querySelectorAll(`[data-follow="${CSS.escape(p.league + ":" + p.id)}"]`).forEach(b => paintFollowBtn(b, on));
    if (typeof repaintPlayersList === "function") repaintPlayersList();
    return on;
  }
  function paintFollowBtn(b, on) {
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", `${on ? "Stop following" : "Follow"} ${b.dataset.name || "player"}`);
    b.innerHTML = b.classList.contains("pp-follow") ? (on ? "★ Following" : "☆ Follow") : (on ? "★" : "☆");
  }
  // A star button. `big` = the player page's "☆ Follow" button.
  const followBtn = (league, id, name, teamId, team, big) => `<button type="button" class="${big ? "pp-follow" : "pl-star"}" data-follow="${esc(league)}:${esc(String(id))}"
      data-name="${esc(name)}" data-team-id="${esc(String(teamId || ""))}" data-team="${esc(team || "")}" aria-pressed="${followingPlayer(league, id)}"
      aria-label="${followingPlayer(league, id) ? "Stop following" : "Follow"} ${esc(name)}">${big ? (followingPlayer(league, id) ? "★ Following" : "☆ Follow") : (followingPlayer(league, id) ? "★" : "☆")}</button>`;
  $app.addEventListener("click", e => {
    const b = e.target.closest("[data-follow]");
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const [league, id] = b.dataset.follow.split(":");
    b.disabled = true;
    toggleFollowPlayer({ league, id, name: b.dataset.name, team_id: b.dataset.teamId, team: b.dataset.team }).finally(() => { b.disabled = false; });
  }, true);
  // A tappable name (blue, with ›) for a player with an ESPN id.
  const playerLink = (league, a, label) => a && a.id && LEAGUE[league]
    ? `<button type="button" class="pl-link" data-player="${esc(league)}:${esc(String(a.id))}" data-name="${esc(a.displayName || label || "")}">${esc(label)}</button>`
    : esc(label);
  async function loadPlayerPage(force) {
    const v = state.playerView, key = `${v.league}:${v.id}`, cur = state.playerPages[key];
    if (cur && (cur.loading || (!force && Date.now() - cur.at < 5 * 60e3))) return;
    state.playerPages[key] = { ...(cur || {}), loading: true };
    const r = document.getElementById("refresh"); if (r) r.classList.add("spin");
    try {
      const base = `${ATHLETE}/${LEAGUE[v.league].path}/athletes/${encodeURIComponent(v.id)}`;
      const [bio, ov] = await Promise.all([getJSON(base), getJSON(`${base}/overview`).catch(() => ({}))]);
      state.playerPages[key] = { at: Date.now(), bio: bio.athlete || {}, ov: ov || {} };
    } catch (err) { state.playerPages[key] = { ...(cur || {}), at: Date.now(), loading: false, err: String(err.message || err) }; }
    if (state.tab === "player" && state.playerView && `${state.playerView.league}:${state.playerView.id}` === key) paintPlayerPage();
  }
  function renderPlayerPage() {
    const v = state.playerView;
    document.getElementById("view").innerHTML = `
      <header class="top sticky-top brand-head">
        <div><button class="btn link back" type="button" id="playerBack">‹ ${esc((v.fromTitle || "Back").trim().slice(0, 32))}</button></div>
        <button class="icon-btn" id="refresh" aria-label="Refresh">${ICON.refresh}</button>
      </header>
      <div id="playerPage"><div class="empty">Loading ${esc(v.name || "player")}…</div></div>`;
    document.getElementById("playerBack").onclick = () => { state.tab = v.from || "today"; renderApp(); restoreScroll(v.y); };
    document.getElementById("refresh").onclick = () => loadPlayerPage(true);
    paintPlayerPage();
    loadPlayerPage(false);
  }
  // Which stats to show in the game log: the first three of these the sport has.
  const LOG_PICK = ["G", "A", "PTS", "REB", "AST", "SV", "GA", "SV%", "REC", "C/ATT", "CMP", "CAR", "YDS", "TD", "INT", "TOT", "SACK", "H", "HR", "RBI", "IP", "ER", "K", "MIN"];
  // The 6 headline stats (in ESPN's order): the first 6 of these the player has. "All stats" shows the rest.
  const GRID_PICK = ["PTS", "REB", "AST", "FG%", "3P%", "STL", "G", "A", "+/-", "W", "GAA", "SV%", "SO", "CMP", "ATT", "YDS", "TD", "INT", "RTG",
    "REC", "TGTS", "AVG", "LNG", "CAR", "TOT", "SOLO", "SACK", "FF", "H", "HR", "RBI", "R", "AB", "OBP", "L", "ERA", "SV", "IP", "WHIP", "BB", "GP", "MIN", "S"];
  const splitName = n => /regular/i.test(n) ? "Season" : /last/i.test(n) ? "Last 5" : /career/i.test(n) ? "Career" : /post/i.test(n) ? "Playoffs" : n;
  function paintPlayerPage() {
    const box = document.getElementById("playerPage");
    if (!box) return;
    const v = state.playerView, d = state.playerPages[`${v.league}:${v.id}`];
    const r = document.getElementById("refresh"); if (r && d && !d.loading) r.classList.remove("spin");
    if (!d || !d.bio) { if (d && d.err) box.innerHTML = `<div class="empty">Couldn't load this player. Tap ↻ to try again.</div>`; return; }
    const a = d.bio, ov = d.ov || {}, team = a.team || {};
    const color = team.color ? `#${String(team.color).replace(/[^0-9a-f]/gi, "").slice(0, 6)}` : "var(--accent)";
    const inj = (a.injuries || [])[0];
    const injDetail = inj ? [inj.details && (inj.details.type || inj.details.detail), inj.details && inj.details.returnDate ? `expected back ${new Date(inj.details.returnDate).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}` : ""].filter(Boolean).join(" · ") : "";
    const status = inj ? inj.status || (a.status || {}).name : (a.status || {}).name || "";
    const bad = inj && /out|reserve|doubt|question|day-to-day|suspend/i.test(inj.status || "");
    const facts = [a.age ? `Age ${a.age}` : "", a.displayHeight, a.displayWeight, (a.college || {}).name || (a.birthPlace && a.birthPlace.country !== "USA" ? a.birthPlace.country : "")].filter(Boolean);
    // Stats: season / last games / career (ESPN's projections left out).
    const st = ov.statistics || {}, splits = (st.splits || []).filter(s => !/project/i.test(s.displayName || ""));
    const si = Math.min(v.split || 0, Math.max(0, splits.length - 1)), sp = splits[si];
    const labels = st.labels || [], names = st.displayNames || st.names || [];
    const cells = sp ? labels.map((l, i) => ({ l, n: names[i] || l, v: (sp.stats || [])[i] })).filter(c => c.v != null && c.v !== "") : [];
    const top = new Set(); for (const k of GRID_PICK) { const i = cells.findIndex(c => c.l === k); if (i >= 0 && top.size < 6) top.add(i); }
    const shown = v.allStats ? cells : cells.filter((c, i) => top.has(i));
    const grid = shown.map(c => `<div title="${esc(c.n)}"><b>${esc(c.v)}</b><span>${esc(v.allStats ? c.n : c.l)}</span></div>`).join("");
    // Latest note and recent games.
    const note = ov.rotowire && (ov.rotowire.headline || ov.rotowire.description) ? { text: ov.rotowire.headline || ov.rotowire.description, at: ov.rotowire.published }
      : (ov.news || [])[0] ? { text: ov.news[0].headline, at: ov.news[0].published } : null;
    const gl = ov.gameLog || {}, glStats = (gl.statistics || [])[0] || {}, glLabels = glStats.labels || [];
    const cols = LOG_PICK.filter(l => glLabels.includes(l)).slice(0, 3);
    const games = (glStats.events || []).slice(0, 5).map(ev => {
      const info = (gl.events || {})[ev.eventId] || {};
      const when = info.gameDate ? new Date(info.gameDate).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
      const res = info.gameResult ? `<span class="${info.gameResult === "W" ? "w" : info.gameResult === "L" ? "l" : ""}">${esc(info.gameResult)} ${esc(info.score || "")}</span>` : esc(info.score || "");
      return `<tr class="tap-game" data-game="${esc(v.league)}:${esc(ev.eventId)}"><td class="tm">${esc(when)} ${esc(info.atVs || "")} ${esc((info.opponent || {}).abbreviation || "")}</td><td>${res}</td>${cols.map(c => `<td>${esc((ev.stats || [])[glLabels.indexOf(c)] ?? "")}</td>`).join("")}</tr>`;
    }).join("");
    box.innerHTML = `
      <section class="card pp-bio">
        <div class="pp-av" style="background:${esc(color)}">${esc(a.jersey || (a.displayName || "?").split(" ").map(w => w[0]).join("").slice(0, 2))}</div>
        <div class="pp-who"><h1>${esc(a.displayName || v.name)}</h1>
          ${LEAGUE[v.league] && !isPeople(v.league) ? followBtn(v.league, v.id, a.displayName || v.name, team.id, team.displayName, true) : ""}
          <div class="small muted">${[((a.position || {}).abbreviation), a.jersey ? `#${a.jersey}` : ""].filter(Boolean).map(esc).join(" · ")}${team.id ? ` · <button type="button" class="pl-link" data-team="${esc(v.league)}:${esc(String(team.id))}">${esc(team.displayName || team.name || "")}</button>` : ""}</div>
          ${facts.length ? `<div class="small muted">${facts.map(esc).join(" · ")}</div>` : ""}
          ${status ? `<span class="pp-status ${bad ? "bad" : "ok"}">● ${esc(status)}${injDetail ? ` · ${esc(injDetail)}` : ""}</span>` : ""}
          ${inj && (inj.shortComment || inj.longComment) ? `<div class="small pp-injnote">${esc(inj.shortComment || inj.longComment)}</div>` : ""}
        </div>
      </section>
      ${cells.length ? `<section class="card"><div class="card-head">Stats<span>${esc(splitName((sp && sp.displayName) || ""))}</span></div>
        ${splits.length > 1 ? `<div class="seg pp-seg" role="group" aria-label="Which stats">${splits.map((s, i) => `<button type="button" data-split="${i}" aria-pressed="${i === si}">${esc(splitName(s.displayName || ""))}</button>`).join("")}</div>` : ""}
        <div class="pp-grid">${grid}</div>
        ${cells.length > shown.length || v.allStats ? `<button type="button" class="btn link small pp-more" id="ppAll">${v.allStats ? "Fewer stats" : `All ${cells.length} stats`}</button>` : ""}
      </section>` : `<section class="card"><div class="row muted">No stats yet this season.</div></section>`}
      ${note ? `<section class="card"><div class="card-head">Latest${note.at ? `<span>${esc(new Date(note.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }))}</span>` : ""}</div><div class="pp-note">${esc(note.text)}<div class="small muted">via ESPN</div></div></section>` : ""}
      ${games ? `<section class="card"><div class="card-head">Last ${Math.min(5, (glStats.events || []).length)} games<span>Tap a game for its stats</span></div>
        <table class="stand pp-log"><thead><tr><th class="tm">Game</th><th></th>${cols.map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${games}</tbody></table></section>` : ""}`;
    box.querySelectorAll("[data-split]").forEach(b => b.onclick = () => { v.split = +b.dataset.split; paintPlayerPage(); });
    const all = document.getElementById("ppAll"); if (all) all.onclick = () => { v.allStats = !v.allStats; paintPlayerPage(); };
  }
