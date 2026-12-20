// Sports Digest "unsubscribe" server function: the email's unsubscribe address.
//
// Every email carries a private address for its person: .../functions/v1/unsubscribe?t=<their email code>.
//  - Mail apps' own "Unsubscribe" button (Gmail, Apple Mail) POSTs here (one-click, RFC 8058): email stops right away.
//  - Opening the address in a browser (GET) goes to the app's unsubscribe page, which asks before stopping,
//    so email security scanners that open every link can't unsubscribe anyone by accident.
// It can only switch off "Send me email" for the person whose code it is (database function email_pref).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const CODE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handler(req: Request): Promise<Response> {
  const t = new URL(req.url).searchParams.get("t") ?? "";
  const app = (Deno.env.get("APP_URL") ?? "https://brockstien.github.io/sports-digest-app/").replace(/\/?$/, "/");
  if (req.method === "GET" || req.method === "HEAD") {
    return new Response(null, { status: 302, headers: { Location: CODE.test(t) ? `${app}#unsub=${t.toLowerCase()}` : app } });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!CODE.test(t)) return new Response("Unknown unsubscribe link", { status: 404 });
  let key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!key) { try { key = Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"))[0] as string ?? ""; } catch { /* none */ } }
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data, error } = await db.rpc("email_pref", { t, action: "stop" });
  if (error) return new Response("Something went wrong. Try the link in the email again.", { status: 500 });
  if (!data?.ok) return new Response("Unknown unsubscribe link", { status: 404 });
  return new Response("You're unsubscribed from the Sports Digest email.", { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

if (!(globalThis as any).__SD_TEST__) Deno.serve(handler);
