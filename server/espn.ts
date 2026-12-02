// Sports Digest "espn" function: a backup route to ESPN's public data.
// Some phones and networks (e.g. iCloud Private Relay) get "Access Denied" from ESPN.
// When that happens, the app asks this function instead, which fetches the same address from ESPN.
// Only ESPN's public JSON addresses are allowed, so it can't be used to reach anything else.
const HOSTS = new Set(["site.api.espn.com", "site.web.api.espn.com"]);
const PREFIXES = ["/apis/site/v2/sports/", "/apis/v2/sports/", "/apis/common/v3/sports/", "/apis/search/v2"];
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "*" };

// Short in-memory cache so many phones asking for the same scoreboard make one ESPN request.
const cache = new Map<string, { at: number; status: number; body: string }>();
const TTL = 30_000;
const MAX_CACHE = 200;

function reply(status: number, body: string, extra: Record<string, string> = {}) {
  return new Response(body, {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "public, max-age=30", ...extra },
  });
}

export function allowed(raw: string | null): URL | null {
  if (!raw) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:" || !HOSTS.has(u.hostname) || u.username || u.password || u.port) return null;
  if (!PREFIXES.some(p => u.pathname.startsWith(p))) return null;
  if (u.pathname.includes("..")) return null;
  return u;
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "GET") return reply(405, JSON.stringify({ error: "GET only" }));
  const target = allowed(new URL(req.url).searchParams.get("url"));
  if (!target) return reply(400, JSON.stringify({ error: "Only ESPN data addresses are allowed" }));
  const key = target.toString();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return reply(hit.status, hit.body, { "X-Cache": "hit" });
  try {
    const r = await fetch(key, { headers: { Accept: "application/json", "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
    const body = await r.text();
    const isJson = (r.headers.get("content-type") || "").includes("json");
    if (!r.ok || !isJson) return reply(502, JSON.stringify({ error: `ESPN ${r.status}` }), { "Cache-Control": "no-store" });
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
    cache.set(key, { at: Date.now(), status: 200, body });
    return reply(200, body);
  } catch (e) {
    return reply(504, JSON.stringify({ error: "ESPN didn't answer" }), { "Cache-Control": "no-store" });
  }
}

if (!(globalThis as any).__SD_TEST__) Deno.serve(handle);
