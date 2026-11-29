// Builds app.js from the files in src/ (the app has no build tools; this is the only step).
//   node build.mjs          write app.js
//   node build.mjs --check  fail if app.js is out of date with src/
// The parts run in one shared scope, in file-name order, exactly as if they were one file.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
const dir = new URL("./src/", import.meta.url);
const read = f => readFileSync(new URL(f, dir), "utf8");
const parts = readdirSync(dir).filter(f => /^\d\d[a-z]?-.*\.js$/.test(f)).sort();
const body = parts.map(f => `\n  // ==================================================== ${f}\n` +
  read(f).split("\n").filter((l, i) => !(i < 2 && l.startsWith("// "))).join("\n").replace(/\n+$/, "\n")).join("");
const out = read("_header.js") + body + read("_footer.js");
const target = new URL("./app.js", import.meta.url);
if (process.argv.includes("--check")) {
  if (readFileSync(target, "utf8") !== out) { console.error("app.js is out of date: run `node build.mjs`"); process.exit(1); }
  console.log("app.js is up to date");
} else { writeFileSync(target, out); console.log(`app.js built from ${parts.length} files (${out.split("\n").length} lines)`); }
