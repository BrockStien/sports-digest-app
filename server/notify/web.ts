// Sports Digest alert checker: The web endpoint: the cron run, and the "Send a test alert" request.
// Part of the "notify" server function (entry: server/notify.ts).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";
import { ESPN_UA } from "./espn.ts";
import { Deps, run } from "./run.ts";

// ============================================================ web endpoint
export const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };

// "Send me a test alert" from My Teams: a signed-in person, their own phones only, at most once a minute.
export async function testAlert(db: any, token: string, appUrl: string, send: Deps["send"], now = Date.now()) {
  const { data: u, error } = await db.auth.getUser(token);
  if (error || !u?.user) return { status: 401, body: { error: "Please sign in again." } };
  const uid = u.user.id, key = `test:${uid}`;
  const { data: last } = await db.from("notify_meta").select("value").eq("key", key).maybeSingle();
  if (last && now - Number(last.value) < 60e3) return { status: 429, body: { error: "One test a minute. Try again shortly." } };
  await db.from("notify_meta").upsert({ key, value: String(now) });
  const { data: phones } = await db.from("push_subscriptions").select("endpoint,p256dh,auth").eq("user_id", uid);
  if (!phones?.length) return { status: 200, body: { sent: 0, phones: 0 } };
  const payload = JSON.stringify({ title: "🔔 Test alert from Sports Digest", body: "If you see this, alerts reach this phone.", tag: `test-${now}`, url: appUrl + "#games" });
  let sent = 0; const ok: string[] = [], dead: string[] = [];
  for (const ph of phones) {
    try { await send(ph, payload, { TTL: 600, urgency: "high" }); sent++; ok.push(ph.endpoint); }
    catch (err: any) { if (err?.statusCode === 404 || err?.statusCode === 410) dead.push(ph.endpoint); }
  }
  if (ok.length) await db.rpc("push_mark_sent", { eps: ok });
  if (dead.length) await db.from("push_subscriptions").delete().in("endpoint", dead);
  return { status: 200, body: { sent, phones: phones.length, removed: dead.length } };
}

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const secret = Deno.env.get("CRON_SECRET") ?? "";
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const isTest = req.method === "POST" && bearer && req.headers.get("x-cron-secret") === null && new URL(req.url).searchParams.get("test") === "1";
  if (!isTest && (!secret || req.headers.get("x-cron-secret") !== secret)) return new Response("Forbidden", { status: 403 });
  const pub = Deno.env.get("VAPID_PUBLIC_KEY"), priv = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!pub || !priv) return new Response("Missing VAPID keys", { status: 500 });
  webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") || "mailto:admin@example.com", pub, priv);
  // Supabase provides the service key automatically (classic name first, newer "secret keys" as a fallback).
  let key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!key) { try { key = Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"))[0] as string ?? ""; } catch { /* none */ } }
  if (!key) return new Response("No service key available", { status: 500 });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const sendPush: Deps["send"] = async (s, payload, opts) => {
    await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, opts);
  };
  if (isTest) {
    try {
      const r = await testAlert(db, bearer, (Deno.env.get("APP_URL") ?? "").replace(/\/?$/, "/"), sendPush);
      return Response.json(r.body, { status: r.status, headers: CORS });
    } catch (err) { return Response.json({ error: String(err) }, { status: 500, headers: CORS }); }
  }
  try {
    const log = await run({
      db, now: Date.now(), appUrl: (Deno.env.get("APP_URL") ?? "").replace(/\/?$/, "/"),
      fetchJSON: async (url) => {
        const r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": ESPN_UA }, signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      },
      send: sendPush,
    });
    return Response.json(log);
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
