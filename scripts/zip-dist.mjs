// Packs dist/ into dist.zip (files at the top level, ready for a Cloudflare
// Pages direct upload) after a few safety checks.
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { loadEnv } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const REQUIRED = ["index.html", "app.js", "app.css", "_redirects", "_headers", "version.json"];
const files = readdirSync(dist);
// A failed check must never leave an older (maybe broken) dist.zip behind to upload by mistake.
rmSync(path.join(root, "dist.zip"), { force: true });

const fail = (msg) => {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
};

for (const f of REQUIRED) if (!files.includes(f)) fail(`dist/${f} is missing.`);
if (readFileSync(path.join(dist, "_redirects"), "utf8") !== "/*    /index.html    200\n") fail("dist/_redirects is not the SPA rule.");

const js = readFileSync(path.join(dist, "app.js"), "utf8");
if (!js.includes(JSON.parse(readFileSync(path.join(dist, "version.json"), "utf8")).builtAt)) fail("version.json doesn't match app.js, so scanners would keep reloading. Build again.");
const html = readFileSync(path.join(dist, "index.html"), "utf8");
const all = js + html + readFileSync(path.join(dist, "app.css"), "utf8");

// Never ship a service-role key.
for (const jwt of all.match(/eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g) ?? []) {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
    if (payload.role && payload.role !== "anon") fail(`Bundle contains a "${payload.role}" key. Use the anon key only.`);
  } catch {
    /* not a JWT */
  }
}
if (/sb_secret_[A-Za-z0-9_-]{16,}/.test(all)) fail("Bundle contains a Supabase secret key. Use the anon / publishable key only.");

// The PIN ships as a hash only.
const env = loadEnv("production", root, "");
const pin = (env.VITE_SHOP_PIN ?? "").trim();

// A build without these opens to "Not connected" (or with no shop PIN) on every phone.
const url = (env.VITE_SUPABASE_URL ?? "").trim();
if (!url || !(env.VITE_SUPABASE_ANON_KEY ?? "").trim()) fail("VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY is empty. Put them in .env and build again.");
if (!pin) fail("VITE_SHOP_PIN is empty. Put it in .env and build again.");
if (!js.includes(url.replace(/\/+$/, ""))) fail("The Supabase URL in .env is not in the bundle. Build again with `npm run build:pages`.");
if (pin && pin.length >= 4 && all.includes(pin)) fail("The plain shop PIN ended up in the bundle.");
if (/skid\s*mark/i.test(all) || /["'`]SM-/.test(all)) fail("Old brand text found in the bundle.");
if (!/\/app\.js/.test(html)) fail("index.html does not load /app.js.");

// Folders too (the safety manual lives in safety/). Images and PDFs are already compressed.
const packed = /\.(png|webp|jpe?g|pdf)$/i;
const zip = new JSZip();
const add = (dir) => {
  for (const e of readdirSync(path.join(dist, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) add(rel);
    else zip.file(rel, readFileSync(path.join(dist, rel)), { compression: packed.test(e.name) ? "STORE" : "DEFLATE" });
  }
};
add("");
const out = path.join(root, "dist.zip");
writeFileSync(out, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", platform: "UNIX" }));
console.log(`✓ dist.zip: ${files.join(", ")}`);
