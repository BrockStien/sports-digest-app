// Sports Digest alert checker: Starts the daily email (GitHub workflow) at 7:45 AM Central, with retries.
// Part of the "notify" server function (entry: server/notify.ts).
import { Deps } from "./run.ts";

// ---- Daily email (GitHub Actions workflow in BrockStien/Sports-Email). GitHub's own schedule runs hours late, so this
// starts it: 7:45 AM Central, then 8:00, 8:15, 8:30, 8:45 if it still hasn't gone out. After 8:45 there's no email that day
// (Brock's rule); at 9:00 the admins get a note that it didn't go out. Started with only_if_unsent=true: the workflow skips
// if today's email already went out, and skips after 8:50 AM Central. Needs GITHUB_DISPATCH_TOKEN (Actions on that one repo).
export const EMAIL_TRIES = [465, 480, 495, 510, 525];   // minutes after midnight, Central
export function centralClock(t: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(t)).map(x => [x.type, x.value]));
  const mins = +p.hour * 60 + +p.minute;
  return { day: `${p.year}-${p.month}-${p.day}`, mins, midnight: t - mins * 60e3 - (t % 60e3) };
}
export async function dailyEmailRun(d: Deps): Promise<string | null> {
  const c = centralClock(d.now);
  const tryNow = EMAIL_TRIES.includes(c.mins), giveUp = c.mins === 540;
  if (!tryNow && !giveUp) return null;
  const { data: sent } = await d.db.from("audit_log").select("at").eq("source", "email").eq("level", "ok").gte("at", new Date(c.midnight).toISOString()).limit(1);
  if ((sent ?? []).length) return null;   // already out today
  if (giveUp) {
    await d.db.from("audit_log").insert({ source: "email", level: "error", title: "Daily email didn't go out today",
      detail: "It was tried at 7:45 AM and every 15 minutes until 8:45 AM Central without going out, so there's no email today (the rule is: none after 8:45)." });
    return "gave up";
  }
  const token = Deno.env.get("GITHUB_DISPATCH_TOKEN");
  if (!token) return "no GITHUB_DISPATCH_TOKEN";
  const r = await (d.fetch ?? fetch)("https://api.github.com/repos/BrockStien/Sports-Email/actions/workflows/daily-sports-email.yml/dispatches", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "sports-digest-watcher" },
    body: JSON.stringify({ ref: "main", inputs: { only_if_unsent: "true" } }),
  });
  if (r.status !== 204) {
    await d.db.from("audit_log").insert({ source: "email", level: "warn", title: "Couldn't start the daily email", detail: `GitHub said ${r.status} at ${Math.floor(c.mins / 60)}:${String(c.mins % 60).padStart(2, "0")} Central. Trying again in 15 minutes (until 8:45).` });
    return `start failed ${r.status}`;
  }
  return `started (try ${EMAIL_TRIES.indexOf(c.mins) + 1} of ${EMAIL_TRIES.length})`;
}
