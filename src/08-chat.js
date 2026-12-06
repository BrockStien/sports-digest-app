// Chat: groups, threads, game discussions, app posts.
// Part of app.js: edit here, then run `node build.mjs` (see README).
  // ------------------------------------------------------------------- chat
  // Private groups with a General chat and a thread per game. Messages arrive live
  // (Supabase Realtime), with a quiet refresh every few seconds as a backup.
  const chatReady = () => state.chat.ok !== false && !!state.user;
  // Yellow count on the 🏆 button: picks still to make in this group this week.
  const pkBadge = g => { const n = ((state.pkSum || {})[g.id] || {}).toPick || 0; return n ? `<span class="pk-badge">${n > 99 ? "99+" : n}</span>` : ""; };
  const nameOf = (uid) => (state.chat.members.find(m => m.user_id === uid) || {}).display_name || "Former member";
  const me = () => state.user && state.user.id;

  function chatTime(iso) {
    const d = new Date(iso), now = new Date();
    const opts = sameLocalDay(d, now) ? { hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" };
    return new Intl.DateTimeFormat("en-US", opts).format(d);
  }
  const sameLocalDay = (a, b) => a.toDateString() === b.toDateString();

  // Highlight @mentions of people in the group.
  function chatText(body) {
    let html = esc(body);
    const names = state.chat.members.map(m => m.display_name).filter(Boolean).sort((a, b) => b.length - a.length);
    for (const n of names) {
      const re = new RegExp("@" + n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w])", "gi");
      html = html.replace(re, m => `<span class="mention">${m}</span>`);
    }
    return html;
  }

  function threadLabel(key, title) {
    if (key === "general") return "General";
    return title || key;
  }

  async function loadGroups() {
    const { data, error } = await sb.from("group_members")
      .select("group_id, role, chat_notify, pk_remind, last_read_at, display_name, groups(id, name, invite_code, created_by, pickem)")
      .eq("user_id", me());
    if (error) {
      // Chat tables not created yet (chat-setup.sql not run): hide chat quietly.
      if (/does not exist|schema cache|PGRST20/i.test(error.message + (error.code || ""))) {
        state.chat.ok = false;
        const t = document.querySelector('.tabs button[data-tab="chat"]');
        if (t) t.remove();
        if (state.tab === "chat") { state.tab = "today"; renderApp(); }
      }
      state.chat.groups = [];
      return;
    }
    state.chat.ok = true;
    const groups = (data || []).filter(r => r.groups).map(r => ({ ...r.groups, my: r }));
    if (groups.length) {
      const { data: recent } = await sb.from("messages").select("group_id, user_id, body, deleted, thread_title, created_at, app")
        .in("group_id", groups.map(g => g.id)).order("created_at", { ascending: false }).limit(200);
      for (const g of groups) {
        const mine = (recent || []).filter(m => m.group_id === g.id);
        g.last = mine[0] || null;
        g.unread = mine.some(m => m.user_id !== me() && new Date(m.created_at) > new Date(g.my.last_read_at));
      }
      groups.sort((a, b) => new Date(b.last ? b.last.created_at : 0) - new Date(a.last ? a.last.created_at : 0));
    }
    state.chat.groups = groups;
    paintChatBadge();
  }

  function paintChatBadge() {
    const btn = document.querySelector('.tabs button[data-tab="chat"]');
    if (btn) btn.classList.toggle("unread", (state.chat.groups || []).some(g => g.unread));
  }

  function stopLive() {
    clearInterval(state.chat.poll); state.chat.poll = null;
    if (state.chat.channel) { try { sb.removeChannel(state.chat.channel); } catch (e) {} state.chat.channel = null; }
  }
  function startLive(groupId, onChange) {
    stopLive();
    try {
      state.chat.channel = sb.channel("group-" + groupId)
        .on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: `group_id=eq.${groupId}` }, () => onChange())
        .subscribe();
    } catch (e) { /* Realtime not available: polling below still works */ }
    state.chat.poll = setInterval(() => { if (document.visibilityState === "visible") onChange(); }, 8000);
  }

  // ---- Chat tab: list of groups
  async function renderChat() {
    closeGroupInfo();
    const view = document.getElementById("view");
    if (state.chat.groupId) return renderGroup();
    stopLive();
    view.innerHTML = `<header class="top brand-head"><div><div class="kicker">Your groups</div><h1>Chat</h1></div>
      <button type="button" class="icon-btn" data-newgroup aria-label="New group"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button></header>
      <div id="chatBody"><div class="empty">Loading…</div></div>`;
    await loadGroups();
    if (state.tab !== "chat" || state.chat.groupId) return;
    const body = document.getElementById("chatBody");
    if (!body) return;
    if (state.chat.ok === false) {
      body.innerHTML = `<div class="empty">Group chat isn't set up yet.<br><span class="small">Whoever runs Sports Digest needs to run <code>chat-setup.sql</code> in Supabase.</span></div>`;
      return;
    }
    const groups = state.chat.groups;
    body.innerHTML = `
      ${groups.length ? `<section class="card">${groups.map(g => `
        <button type="button" class="grouprow" data-group="${esc(g.id)}">
          <div class="gr-main"><div class="gr-name">${g.unread ? '<span class="dot" aria-label="New messages"></span>' : ""}${esc(g.name)}</div>
            <div class="gr-last">${g.last ? (g.last.deleted ? "<em>Message deleted</em>" : esc(g.last.app && g.last.app.body ? "🏆 " + g.last.app.body : (g.last.thread_title ? g.last.thread_title + ": " : "") + g.last.body)) : "No messages yet"}</div></div>
          <div class="gr-time">${g.last ? esc(chatTime(g.last.created_at)) : ""}</div>
        </button>`).join("")}</section>`
        : `<div class="empty-start"><div class="es-icon" aria-hidden="true">💬</div><div class="es-title">No groups yet</div>
            <div>Chat and run a Pick'em with friends.</div>
            <button type="button" class="btn primary" data-newgroup>＋ New group</button></div>`}
      <p class="invite-tip">Got an invite link? Just open it on this phone.</p>`;
    body.querySelectorAll("[data-group]").forEach(b => b.onclick = () => openGroup(b.dataset.group));
    view.querySelectorAll("[data-newgroup]").forEach(b => b.onclick = openNewGroupSheet);
  }

  // "New group": a sheet that slides up from the bottom (opened by the + in the Chat header).
  function closeNewGroupSheet() {
    const el = document.getElementById("newGroupSheet");
    if (el) el.remove();
    document.removeEventListener("keydown", sheetKeys);
  }
  function sheetKeys(e) { if (e.key === "Escape") closeNewGroupSheet(); }
  function openNewGroupSheet() {
    closeNewGroupSheet();
    document.body.insertAdjacentHTML("beforeend", `<div id="newGroupSheet">
      <div class="ng-bg" data-close></div>
      <form class="ng-sheet" role="dialog" aria-modal="true" aria-labelledby="ngTitle" novalidate>
        <div class="ng-grab" aria-hidden="true"></div>
        <h2 id="ngTitle">New group</h2>
        <p class="muted">Name it, then share the invite link with friends.</p>
        <input id="groupName" type="text" maxlength="40" placeholder="e.g. Brock's crew" autocomplete="off" enterkeyhint="done">
        <p class="error hidden" id="groupErr"></p>
        <div class="ng-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" id="groupCreate">Create</button></div>
      </form></div>`);
    const root = document.getElementById("newGroupSheet");
    root.querySelectorAll("[data-close]").forEach(b => b.onclick = closeNewGroupSheet);
    document.addEventListener("keydown", sheetKeys);
    const input = document.getElementById("groupName");
    setTimeout(() => input.focus(), 50);
    input.oninput = () => document.getElementById("groupErr").classList.add("hidden");
    root.querySelector("form").onsubmit = async ev => {
      ev.preventDefault();
      const name = input.value.trim();
      const err = document.getElementById("groupErr");
      if (!name) { err.textContent = "Give your group a name."; err.classList.remove("hidden"); return; }
      const btn = document.getElementById("groupCreate");
      btn.disabled = true;
      const { data, error } = await sb.from("groups").insert({ name, created_by: me() }).select().single();
      if (error) { btn.disabled = false; err.textContent = error.message; err.classList.remove("hidden"); return; }
      closeNewGroupSheet();
      await loadGroups();
      state.chat.showSettings = true;     // show the invite link right away
      openGroup(data.id);
    };
  }

  // from = { tab, y } when a chat view was opened from another tab (Discuss or Pick'em on the Games tab):
  // its Back button then returns to that tab, at the same spot on the screen.
  const fromLabel = f => f.tab === "chat" ? (f.thread === "general" ? "General" : "Chat") : ({ today: "Games", sched: "Schedule", news: "News", team: "Back", game: "Back" })[f.tab] || "Back";
  function backToFrom() {
    const f = state.chatFrom; state.chatFrom = null;
    if (f.tab === "chat" && f.groupId) { openGroup(f.groupId, f.thread || null, f.title || ""); restoreScroll(f.y); return; }
    state.chat.thread = null; state.chat.groupId = null;
    state.tab = f.tab; if (f.tab !== "team" && f.tab !== "game") store.set("tab", f.tab);
    renderApp(); restoreScroll(f.y);
  }
  function openGroup(id, thread = null, title = "", from = null) {
    state.chatFrom = from;
    if (thread) state.chat.showSettings = false;
    state.chat.groupId = id;
    state.chat.thread = thread;
    state.chat.threadTitle = title;
    if (state.tab !== "chat") { state.tab = "chat"; store.set("tab", "chat"); renderApp(); }
    else renderGroup();
    window.scrollTo(0, 0);
  }

  async function loadMembers(groupId) {
    const { data } = await sb.from("group_members").select("user_id, display_name, role, chat_notify").eq("group_id", groupId).order("joined_at");
    state.chat.members = data || [];
  }

  async function markRead(groupId) {
    await sb.from("group_members").update({ last_read_at: new Date().toISOString() }).eq("group_id", groupId).eq("user_id", me());
    const g = (state.chat.groups || []).find(x => x.id === groupId);
    if (g) { g.unread = false; g.my.last_read_at = new Date().toISOString(); }
    paintChatBadge();
  }

  // ---- One group: its threads (or one thread)
  async function renderGroup() {
    const view = document.getElementById("view");
    const id = state.chat.groupId;
    await loadGroups();                     // always re-check: you may have been removed
    if (state.chat.groupId !== id) return;  // moved on while loading
    const g = (state.chat.groups || []).find(x => x.id === id);
    if (!g) { state.chat.groupId = null; toast("You're not in that group anymore."); return renderChat(); }
    if (state.chat.thread === "pickem") return renderPickem(g);
    if (!state.chat.thread) state.chat.thread = "general";   // a group opens straight into its chat
    return renderThread(g);
  }

  // Game threads as chips under the header: General + threads with a message in the last 7 days.
  async function paintThreadChips(g) {
    const box = document.getElementById("threadChips");
    if (!box) return;
    const { data } = await sb.from("messages").select("thread, thread_title, user_id, created_at")
      .eq("group_id", g.id).order("created_at", { ascending: false }).limit(300);
    if (!document.getElementById("threadChips") || state.chat.groupId !== g.id) return;
    const cur = state.chat.thread, weekAgo = Date.now() - 7 * 864e5, unreadSince = new Date(g.my.last_read_at);
    const byThread = new Map([["general", null]]);
    for (const m of data || []) if (!byThread.has(m.thread) && (m.thread === cur || new Date(m.created_at) > weekAgo)) byThread.set(m.thread, m);
    if (cur !== "general" && !byThread.has(cur)) byThread.set(cur, { thread_title: state.chat.threadTitle });
    if (byThread.size < 2) { box.innerHTML = ""; box.classList.add("hidden"); return; }
    box.classList.remove("hidden");
    box.innerHTML = [...byThread.entries()].map(([t, m]) => {
      const unread = m && m.user_id && m.user_id !== me() && t !== cur && new Date(m.created_at) > unreadSince;
      return `<button type="button" data-thread="${esc(t)}" data-title="${esc(m ? m.thread_title || "" : "")}" aria-pressed="${t === cur}">${t === "general" ? "💬 General" : "🏟 " + esc(threadLabel(t, m && m.thread_title))}${unread ? '<span class="dot" aria-label="New messages"></span>' : ""}</button>`;
    }).join("");
    box.querySelectorAll("[data-thread]").forEach(b => b.onclick = () => {
      if (b.dataset.thread === state.chat.thread) return;
      const from = state.chatFrom;
      openGroup(g.id, b.dataset.thread, b.dataset.title, from);
    });
  }

  // Group info (invite link, alerts, people, leave): a sheet from the ⋯ button.
  function closeGroupInfo() {
    const el = document.getElementById("groupInfo");
    if (el) el.remove();
    state.chat.showSettings = false;
    document.removeEventListener("keydown", infoKeys);
  }
  function infoKeys(e) { if (e.key === "Escape") closeGroupInfo(); }
  async function openGroupInfo(g) {
    closeGroupInfo();
    if (!state.chat.members.length) await loadMembers(g.id);
    document.body.insertAdjacentHTML("beforeend", `<div id="groupInfo">
      <div class="ng-bg" data-close></div>
      <div class="info-sheet" role="dialog" aria-modal="true" aria-label="Group info">
        <div class="info-top"><h2>${esc(g.name)}</h2><button type="button" class="btn link" data-close>Done</button></div>
        <div id="gsettings"></div></div></div>`);
    document.querySelectorAll("#groupInfo [data-close]").forEach(b => b.onclick = closeGroupInfo);
    document.addEventListener("keydown", infoKeys);
    state.chat.showSettings = true;
    paintSettings(g);
  }

  function paintSettings(g) {
    const box = document.getElementById("gsettings");
    if (!box) return;
    if (!state.chat.showSettings) { box.innerHTML = ""; return; }
    const owner = g.my.role === "owner";
    const link = location.origin + location.pathname + "#join=" + g.invite_code;
    const notifyNote = PUSH_ON ? "" : `<p class="hint" style="margin:0 0 8px">Phone alerts start working once notifications are set up for Sports Digest.</p>`;
    box.innerHTML = `<section class="card" style="padding:14px">
      <div class="label">Invite friends</div>
      <div class="invite"><input type="text" readonly value="${esc(link)}" id="inviteLink" aria-label="Invite link">
        <button class="btn" id="shareLink" style="height:46px">${navigator.share ? "Share" : "Copy"}</button></div>
      <div class="small muted" style="margin:4px 0 12px">Anyone with this link can join (up to 50 people).
        ${owner ? `<button class="btn link small" id="newLink" style="padding:0">Make a new link</button>` : ""}</div>
      <div class="switch-row" style="padding:10px 0"><div class="txt"><div>Phone alerts for this group</div></div>
        <select id="chatNotify" aria-label="Phone alerts for this group">
          ${[["all", "Every message"], ["mentions", "When I'm @mentioned"], ["off", "Off"]].map(([k, l]) => `<option value="${k}" ${g.my.chat_notify === k ? "selected" : ""}>${l}</option>`).join("")}
        </select></div>${notifyNote}
      ${pkContests(g.pickem).length ? `<div class="switch-row" style="padding:10px 0"><div class="txt"><div>Pick'em reminders</div><div class="small muted">30 minutes before the day's first game, if you still have picks to make</div></div>
        <select id="pkRemind" aria-label="Pick'em reminders">
          <option value="on" ${g.my.pk_remind !== false ? "selected" : ""}>On</option><option value="off" ${g.my.pk_remind === false ? "selected" : ""}>Off</option>
        </select></div>` : ""}
      <div class="switch-row" style="padding:10px 0"><div class="txt"><div>My name here</div></div>
        <input type="text" id="myName" maxlength="40" value="${esc(g.my.display_name)}" style="width:150px;height:38px" aria-label="My name in this group"></div>
      <div class="label" style="margin-top:12px">People (${state.chat.members.length})</div>
      <div class="members">${state.chat.members.map(m => `<div class="member"><span>${esc(m.display_name)}${m.role === "owner" ? ' <span class="small muted">· owner</span>' : ""}${m.user_id === me() ? ' <span class="small muted">· you</span>' : ""}</span>
        ${owner && m.user_id !== me() ? `<button class="btn link small" data-remove="${esc(m.user_id)}" style="padding:0">Remove</button>` : ""}</div>`).join("")}</div>
      <div style="margin-top:12px">${owner
        ? `<button class="btn danger" id="deleteGroup">Delete group</button>`
        : `<button class="btn danger" id="leaveGroup">Leave group</button>`}</div>
    </section>`;
    const share = document.getElementById("shareLink");
    share.onclick = async () => {
      if (navigator.share) { try { await navigator.share({ title: `Join ${g.name} on Sports Digest`, url: link }); return; } catch (e) { return; } }
      try { await navigator.clipboard.writeText(link); toast("Invite link copied."); }
      catch (e) { document.getElementById("inviteLink").select(); toast("Select the link and copy it."); }
    };
    const nl = document.getElementById("newLink");
    if (nl) nl.onclick = async () => {
      if (!confirm("Make a new invite link? The old one will stop working.")) return;
      const { data, error } = await sb.rpc("new_invite_code", { g: g.id });
      if (error) return toast(error.message);
      g.invite_code = data; paintSettings(g); toast("New invite link ready.");
    };
    document.getElementById("chatNotify").onchange = async e => {
      const v = e.target.value;
      const { error } = await sb.from("group_members").update({ chat_notify: v }).eq("group_id", g.id).eq("user_id", me());
      if (error) return toast(error.message);
      g.my.chat_notify = v;
      toast(v === "off" ? "No phone alerts from this group." : v === "all" ? "You'll get every message." : "You'll get alerts when someone @mentions you.");
    };
    const pr = document.getElementById("pkRemind");
    if (pr) pr.onchange = async e => {
      const on = e.target.value === "on";
      const { error } = await sb.from("group_members").update({ pk_remind: on }).eq("group_id", g.id).eq("user_id", me());
      if (error) return toast(error.message);
      g.my.pk_remind = on;
      toast(on ? "You'll get a reminder when you have picks to make." : "No Pick'em reminders from this group.");
    };
    document.getElementById("myName").onchange = async e => {
      const v = e.target.value.trim().slice(0, 40);
      if (!v) { e.target.value = g.my.display_name; return; }
      const { error } = await sb.from("group_members").update({ display_name: v }).eq("group_id", g.id).eq("user_id", me());
      if (error) return toast(error.message);
      g.my.display_name = v; await loadMembers(g.id); paintSettings(g); toast("Name updated.");
    };
    box.querySelectorAll("[data-remove]").forEach(b => b.onclick = async () => {
      const who = nameOf(b.dataset.remove);
      if (!confirm(`Remove ${who} from ${g.name}?`)) return;
      const { error } = await sb.from("group_members").delete().eq("group_id", g.id).eq("user_id", b.dataset.remove);
      if (error) return toast(error.message);
      await loadMembers(g.id); paintSettings(g); toast(`${who} was removed.`);
    });
    const del = document.getElementById("deleteGroup");
    if (del) del.onclick = async () => {
      if (!confirm(`Delete ${g.name} and all its messages for everyone?`)) return;
      const { error } = await sb.from("groups").delete().eq("id", g.id);
      if (error) return toast(error.message);
      stopLive(); state.chat.groupId = null; state.chat.showSettings = false; toast("Group deleted."); renderChat();
    };
    const leave = document.getElementById("leaveGroup");
    if (leave) leave.onclick = async () => {
      if (!confirm(`Leave ${g.name}?`)) return;
      const { error } = await sb.from("group_members").delete().eq("group_id", g.id).eq("user_id", me());
      if (error) return toast(error.message);
      stopLive(); state.chat.groupId = null; state.chat.showSettings = false; toast(`You left ${g.name}.`); renderChat();
    };
  }

  // ---- One thread: the conversation
  async function renderThread(g) {
    const view = document.getElementById("view");
    const id = g.id, thread = state.chat.thread;
    const game = findGame(thread);
    view.innerHTML = `<div class="chat-head">
      <header class="top static brand-head"><div><button class="btn link back" id="back">‹ ${state.chatFrom ? fromLabel(state.chatFrom) : "Chat"}</button>
        <h1 style="font-size:22px">${esc(g.name)}</h1></div>
        <div class="head-actions">
          <button type="button" class="icon-btn pk-head" id="openPickem" aria-label="Pick'em">🏆${pkBadge(g)}</button>
          <button type="button" class="icon-btn" id="gset" aria-label="Group info">⋯</button></div></header>
      <div class="thread-chips hidden" id="threadChips"></div>
      ${game ? `<div class="card scoreline" id="scoreline">${scoreLine(game)}</div>` : ""}</div>
      <div id="msgs" class="msgs" aria-live="polite"><div class="empty">Loading…</div></div>
      <form id="composer" class="composer" novalidate>
        <div id="mentionPick" class="mentionpick hidden"></div>
        <div class="composer-row">
          <textarea id="msg" rows="1" maxlength="1000" placeholder="Message ${esc(g.name)}" aria-label="Message"></textarea>
          <button class="btn primary" id="sendMsg" aria-label="Send">Send</button>
        </div>
      </form>`;
    document.getElementById("back").onclick = () => {
      if (state.chatFrom) return backToFrom();
      state.chat.thread = null; state.chat.groupId = null; renderChat();
    };
    document.getElementById("openPickem").onclick = () => openGroup(id, "pickem", "", state.chatFrom);
    document.getElementById("gset").onclick = () => openGroupInfo(g);
    let lastIds = "";
    const paint = async (scroll) => {
      const { data, error } = await sb.from("messages").select("id, user_id, body, deleted, created_at, app")
        .eq("group_id", id).eq("thread", thread).order("created_at", { ascending: false }).limit(200);
      const box = document.getElementById("msgs");
      if (!box || state.chat.thread !== thread || state.chat.groupId !== id) return;
      if (error) { box.innerHTML = `<div class="empty">${esc(error.message)}</div>`; return; }
      const list = (data || []).reverse();
      const sig = list.map(m => m.id + (m.deleted ? "d" : "")).join(",");
      if (sig === lastIds) return;           // nothing new: don't redraw (keeps your scroll spot)
      const nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 120;
      lastIds = sig;
      const owner = g.my.role === "owner";
      const ACT = { picks: "Make picks ›", results: "See picks ›", board: "Leaderboard ›" };
      box.innerHTML = list.length ? list.map(m => {
        if (m.app && !m.deleted) {   // written by the app (Pick'em): a blue card, not a friend's bubble
          const a = m.app;
          return `<div class="msg app"><div class="app-post">
            <div class="by">${esc(a.title || "🏆 Pick'em")}</div><div>${esc(a.body || m.body)}</div>
            ${(() => {   // long lists show 5 lines + "+N more", which opens the rest right here
              const ls = (a.lines || []).filter(l => !/^\+\d+ more$/.test(l)), old = (a.lines || []).find(l => /^\+\d+ more$/.test(l));
              if (!ls.length) return "";
              const open = (state.chat.openPosts || new Set()).has(m.id), extra = ls.length - 5;
              return `<div class="app-lines">${(open ? ls : ls.slice(0, 5)).map(l => `<div>${esc(l)}</div>`).join("")}
                ${extra > 0 ? `<button type="button" class="btn link small app-more" data-more="${m.id}">${open ? "Show less" : `+${extra} more`}</button>` : old ? `<div class="muted">${esc(old)}</div>` : ""}</div>`;
            })()}
            ${ACT[a.action] ? `<button type="button" class="btn link small app-act" data-app-act="${esc(a.action)}" data-contest="${esc(a.contest || "")}">${ACT[a.action]}</button>` : ""}
          </div><div class="when">${esc(chatTime(m.created_at))}</div></div>`;
        }
        const mine = m.user_id === me();
        const canDelete = !m.deleted && (mine || owner);
        return `<div class="msg ${mine ? "mine" : ""}">
          ${mine ? "" : `<div class="who">${esc(nameOf(m.user_id))}</div>`}
          <div class="bubble ${m.deleted ? "deleted" : ""}" ${canDelete ? `data-del="${m.id}" role="button" tabindex="0" title="Tap to delete"` : ""}>${m.deleted ? "Message deleted" : chatText(m.body)}</div>
          <div class="when">${esc(chatTime(m.created_at))}</div></div>`;
      }).join("") : `<div class="empty">No messages yet. Start the conversation!</div>`;
      box.querySelectorAll("[data-more]").forEach(b => b.onclick = e => {
        e.stopPropagation();
        const s = state.chat.openPosts || (state.chat.openPosts = new Set()), k = +b.dataset.more;
        s.has(k) ? s.delete(k) : s.add(k);
        const y = window.scrollY; lastIds = ""; Promise.resolve(paint(false)).then(() => window.scrollTo(0, y));
      });
      box.querySelectorAll("[data-app-act]").forEach(b => b.onclick = e => {
        e.stopPropagation();
        const v = b.dataset.appAct;
        state.pk = { groupId: id, view: v === "board" ? "board" : v === "results" ? "results" : "picks", setup: false, contest: b.dataset.contest || undefined };
        // Back from there returns to this chat, where you were.
        openGroup(id, "pickem", "", { tab: "chat", groupId: id, thread: state.chat.thread, title: state.chat.threadTitle, y: window.scrollY });
      });
      box.querySelectorAll(".bubble[data-del]").forEach(b => b.onclick = async () => {
        if (!confirm("Delete this message?")) return;
        const { error } = await sb.from("messages").update({ deleted: true }).eq("id", +b.dataset.del);
        if (error) return toast(error.message);
        paint(false);
      });
      if (scroll || nearBottom) window.scrollTo(0, document.body.scrollHeight);
      markRead(id);
    };

    const input = document.getElementById("msg");
    const picker = document.getElementById("mentionPick");
    input.oninput = () => {
      input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 140) + "px";
      const m = input.value.slice(0, input.selectionStart).match(/@([\w .'-]{0,20})$/);
      const options = m ? state.chat.members.filter(x => x.user_id !== me() && x.display_name.toLowerCase().startsWith(m[1].toLowerCase())) : [];
      picker.classList.toggle("hidden", !options.length);
      picker.innerHTML = options.map(x => `<button type="button" data-mention="${esc(x.display_name)}">@${esc(x.display_name)}</button>`).join("");
      picker.querySelectorAll("[data-mention]").forEach(b => b.onclick = () => {
        const before = input.value.slice(0, input.selectionStart).replace(/@[\w .'-]{0,20}$/, "@" + b.dataset.mention + " ");
        input.value = before + input.value.slice(input.selectionStart);
        picker.classList.add("hidden"); input.focus();
      });
    };
    input.onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && !/iphone|ipad|android/i.test(navigator.userAgent)) { e.preventDefault(); document.getElementById("composer").requestSubmit(); } };
    document.getElementById("composer").onsubmit = async ev => {
      ev.preventDefault();
      const body = input.value.trim();
      if (!body) return;
      const btn = document.getElementById("sendMsg");
      btn.disabled = true;
      const { error } = await sb.from("messages").insert({ group_id: id, thread, thread_title: thread === "general" ? "" : (state.chat.threadTitle || "").slice(0, 80), body: body.slice(0, 1000) });
      btn.disabled = false;
      if (error) return toast(/Slow down/.test(error.message) ? "Slow down! Too many messages in a minute." : "Couldn't send: " + error.message);
      input.value = ""; input.style.height = "auto"; picker.classList.add("hidden");
      await paint(true);
    };
    // Typing works right away; members and messages load next.
    await loadMembers(id);
    if (state.chat.showSettings) openGroupInfo(g);   // a new group: show the invite link right away
    await paint(true);
    paintThreadChips(g);
    startLive(id, async () => { await paint(false); paintThreadChips(g); const sl = document.getElementById("scoreline"); const gm = findGame(thread); if (sl && gm) sl.innerHTML = scoreLine(gm); });
  }

  function findGame(key) {
    if (!key || key === "general") return null;
    for (const d of Object.values(state.days)) for (const r of d.leagues) for (const g of r.games) if (g.key === key) return g;
    return null;
  }
  function scoreLine(g) {
    if (isEvent(g)) return `<strong>${esc(g.card)}</strong> · ${g.state === "in" ? '<span class="live">● Live</span>' : g.state === "post" ? "Final" : esc(timeIn(g.start, state.sub.timezone))}`;
    const st = g.state === "in" ? `<span class="live">● ${esc(g.detail)}</span>` : g.state === "post" ? esc(g.detail || "Final") : esc(g.tbd ? "Time TBD" : timeIn(g.start, state.sub.timezone));
    const sc = g.state === "pre" ? "" : ` ${esc(g.away.score)}–${esc(g.home.score)}`;
    return `<strong>${esc(g.away.name)} @ ${esc(g.home.name)}</strong>${sc} · ${st}`;
  }
  function gameTitle(g) {
    const day = new Intl.DateTimeFormat("en-US", { timeZone: state.sub.timezone, weekday: "short", month: "short", day: "numeric" }).format(g.start || new Date());
    return (isEvent(g) ? g.card : `${g.away.name} @ ${g.home.name}`).slice(0, 60) + " · " + day;
  }

  // 💬 Discuss on a game: open (or start) that game's thread in one of your groups.
  async function discuss(key) {
    const g = findGame(key);
    if (!g) return;
    if (!state.chat.groups) await loadGroups();
    const groups = state.chat.groups || [];
    const from = { tab: state.tab, y: window.scrollY };
    if (groups.length === 1) return openGroup(groups[0].id, key, gameTitle(g), from);
    const pick = document.createElement("div");
    pick.className = "sheet";
    pick.innerHTML = `<div class="sheet-card" role="dialog" aria-label="Choose a group"><div class="label">Discuss ${esc(isEvent(g) ? g.card : g.away.name + " @ " + g.home.name)} in…</div>
      ${groups.map(x => `<button type="button" class="btn block" data-g="${esc(x.id)}" style="margin-top:8px">${esc(x.name)}</button>`).join("")}
      <button type="button" class="btn link block" id="cancelPick">Cancel</button></div>`;
    document.body.appendChild(pick);
    pick.onclick = e => { if (e.target === pick || e.target.id === "cancelPick") pick.remove(); };
    pick.querySelectorAll("[data-g]").forEach(b => b.onclick = () => { pick.remove(); openGroup(b.dataset.g, key, gameTitle(g), from); });
  }

  // Invite links: .../#join=CODE
  async function handleJoin(code) {
    store.set("pendingJoin", null);
    const name = (state.sub && state.sub.name) || "";
    const view = document.getElementById("view");
    state.tab = "chat";
    $app.querySelectorAll(".tabs button").forEach(b => b.dataset.tab === "chat" ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
    view.innerHTML = `<header class="top brand-head"><div><div class="kicker">Group invite</div><h1>Join the group?</h1></div></header>
      <form id="joinForm" class="card" style="padding:14px" novalidate>
        <label for="joinName" class="label">Your name in the group</label>
        <input id="joinName" type="text" maxlength="40" value="${esc(name)}" placeholder="First name">
        <p class="error hidden" id="joinErr"></p>
        <button class="btn primary block" style="margin-top:12px">Join group</button>
        <button type="button" class="btn link block" id="noJoin">No thanks</button>
      </form>`;
    document.getElementById("noJoin").onclick = () => { renderApp(); };
    document.getElementById("joinForm").onsubmit = async ev => {
      ev.preventDefault();
      const nm = document.getElementById("joinName").value.trim();
      const err = document.getElementById("joinErr");
      if (!nm) { err.textContent = "Enter a name so friends know who you are."; err.classList.remove("hidden"); return; }
      const { data, error } = await sb.rpc("join_group", { code, name: nm });
      if (error) { err.textContent = error.message; err.classList.remove("hidden"); return; }
      await loadGroups();
      const g = state.chat.groups.find(x => x.id === data);
      toast(g ? `You joined ${g.name}!` : "You're in!");
      openGroup(data);
    };
  }
