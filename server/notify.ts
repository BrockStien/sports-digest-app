// Sports Digest game watcher (Supabase Edge Function "notify").
// Runs every minute (see 3-schedule.sql). In Supabase, create a function named "notify" and paste this whole file in. Checks ESPN for your users' favorite teams and sends
// phone notifications: starting soon, score updates, finals, big plays, close finishes, a morning
// summary, and optional extras: highlight clips, player milestones, comebacks/overtime/upsets,
// period scores, team news, schedule changes, standings, ticket price drops, and golf/racing/UFC.
// Each person picks which ones they want in the app's My Teams screen.
//
// Secrets it needs (Supabase → Edge Functions → Secrets):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT  (from the setup guide)
//   CRON_SECRET  any long random text; the schedule sends it so strangers can't trigger alerts
//   APP_URL      your app's address, opened when someone taps a notification
// SUPABASE_URL and the service key are provided by Supabase automatically.

//
// The code lives in server/notify/ (one file per job); this file just puts it together.

export * from "./notify/espn.ts";
export * from "./notify/people.ts";
export * from "./notify/games.ts";
export * from "./notify/players.ts";
export * from "./notify/events.ts";
export * from "./notify/teamnews.ts";
export * from "./notify/chat.ts";
export * from "./notify/pickem.ts";
export * from "./notify/pickemgroup.ts";
export * from "./notify/run.ts";
export * from "./notify/email.ts";
export * from "./notify/seasons.ts";
export * from "./notify/checks.ts";
export * from "./notify/web.ts";
import { handler } from "./notify/web.ts";

if (!(globalThis as any).__SD_TEST__) Deno.serve(handler);
