// Sports Digest alert checker: Group chat alerts.
// Part of the "notify" server function (entry: server/notify.ts).
import { Deps } from "./run.ts";

// ============================================================ group chat alerts
// Each member chooses per group: every message ("all"), only @mentions, or off.
export type ChatMsg = { id: number; group_id: string; user_id: string | null; thread: string; thread_title: string; body: string; app?: any };
export type Member = { group_id: string; user_id: string; display_name: string; chat_notify: string };

export function mentions(body: string, name: string): boolean {
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const first = name.trim().split(/\s+/)[0];
  const re = new RegExp(`@(${esc(name.trim())}|${esc(first)})(?![\\w])`, "i");
  return re.test(body);
}

// Returns one alert per person per thread (several messages become "3 new messages").
export function chatAlertsFor(msgs: ChatMsg[], members: Member[], groupNames: Map<string, string>, appUrl: string) {
  const out = new Map<string, { user: string; title: string; body: string; tag: string; url: string; count: number; mentioned: boolean }>();
  const name = (g: string, u: string | null) => members.find(m => m.group_id === g && m.user_id === u)?.display_name ?? "Someone";
  for (const m of msgs) {
    if (m.app?.kind === "lock") continue;   // "picks locked" posts sit quietly in the chat (no phone alert)
    for (const mem of members) {
      if (mem.group_id !== m.group_id || mem.user_id === m.user_id || mem.chat_notify === "off") continue;
      const mentioned = mentions(m.body, mem.display_name);
      if (mem.chat_notify === "mentions" && !mentioned) continue;
      const key = `${mem.user_id}|${m.group_id}|${m.thread}`;
      const where = m.thread === "general" ? "" : `${m.thread_title.split(" · ")[0] || "Game"}: `;
      const body = (m.app?.body ? m.app.body : where + m.body).slice(0, 180);
      const prev = out.get(key);
      const group = groupNames.get(m.group_id) ?? "your group";
      const author = m.app ? "🏆 Pick'em" : name(m.group_id, m.user_id);
      out.set(key, {
        user: mem.user_id, tag: `chat-${m.group_id}-${m.thread}`,
        url: `${appUrl}#chat/${m.group_id}/${m.thread}`,
        count: (prev?.count ?? 0) + 1, mentioned: (prev?.mentioned ?? false) || mentioned,
        title: m.app && !prev ? `${m.app.title ?? "🏆 Pick'em"} · ${group}` : (prev?.mentioned || mentioned) ? `💬 ${author} mentioned you · ${group}` : `💬 ${author} · ${group}`,
        body: prev ? `${prev.count + 1} new messages. Latest: ${body}` : body,
      });
    }
  }
  return [...out.values()];
}

export async function chatRun(d: Deps, phones: Map<string, any[]>, log: any, outbox: { userId: string; payload: any; ttl: number }[]) {
  const { data: meta, error } = await d.db.from("notify_meta").select("value").eq("key", "chat_last_id").maybeSingle();
  if (error) { if (!/does not exist|schema cache/i.test(error.message)) log.errors.push("chat: " + error.message); return; }  // chat not set up
  const { data: newest } = await d.db.from("messages").select("id").order("id", { ascending: false }).limit(1);
  const top = newest?.[0]?.id ?? 0;
  if (!meta) {   // first run: start from now, don't replay old messages
    await d.db.from("notify_meta").upsert({ key: "chat_last_id", value: String(top) });
    return;
  }
  const since = Number(meta.value) || 0;
  if (top <= since) return;
  const { data: msgs } = await d.db.from("messages").select("id,group_id,user_id,thread,thread_title,body,deleted,app")
    .gt("id", since).order("id").limit(500);
  const live = (msgs ?? []).filter((m: any) => !m.deleted);
  const last = (msgs ?? []).at(-1)?.id ?? since;
  if (live.length) {
    const groupIds = [...new Set(live.map((m: any) => m.group_id))];
    const { data: members } = await d.db.from("group_members").select("group_id,user_id,display_name,chat_notify").in("group_id", groupIds);
    const { data: groups } = await d.db.from("groups").select("id,name").in("id", groupIds);
    const names = new Map<string, string>((groups ?? []).map((g: any) => [g.id, g.name]));
    for (const a of chatAlertsFor(live, members ?? [], names, d.appUrl)) {
      if (!phones.has(a.user)) continue;
      outbox.push({ userId: a.user, ttl: 6 * 3600, payload: { title: a.title, body: a.body, tag: a.tag, url: a.url } });
      log.chat++;
    }
  }
  await d.db.from("notify_meta").upsert({ key: "chat_last_id", value: String(last) });
}
