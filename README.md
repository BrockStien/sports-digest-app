# Sports Digest app

The web app (GitHub Pages) plus the Supabase server functions it talks to.

## Where the code is

| Path | What it is |
| --- | --- |
| `src/01-core.js` | Setup, theme, shared helpers, ESPN parsing |
| `src/02-shell.js` | Sign-in, the app shell (tabs, header, scrolling) |
| `src/03-myteams.js` | My Teams: teams, alerts, email, calendar, phone setup, notifications |
| `src/04-admin.js` | Admin page (only app admins) |
| `src/05-pages.js` | Team pages and game pages |
| `src/06-pickem.js` | Pick'em |
| `src/07-games.js` | Games tab, News, Schedule & standings, how to watch |
| `src/08-chat.js` | Chat: groups, threads, game discussions |
| `src/09-start.js` | Start-up |
| `style.css`, `index.html`, `sw.js` | Looks, page, offline cache |
| `widget.js` | The Scriptable iPhone widget |
| `server/` | Supabase Edge Functions (deployed pinned to a commit) |

## Changing the app

The browser loads one file, `app.js`, which is **built** from `src/`. Edit the files in `src/`, then:

```
node build.mjs          # rebuild app.js
node build.mjs --check  # confirm app.js matches src/ (run before committing)
```

The parts run in one shared scope, in file-name order, exactly as if they were one file, so a function
in one part can use anything from another. Bump `VERSION` in `sw.js` with each release so phones pick up
the new version.
