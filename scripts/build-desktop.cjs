// Builds the web app as a Next.js standalone server for the desktop bundle
// and assembles the folder Electron (and electron-builder) expect.
//
//   npm run build:desktop
//
// Afterwards: cd desktop && npm start
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");

console.log("next build (DESKTOP_BUILD=1, output: standalone)");

const build = spawnSync("npx", ["next", "build", "--webpack"], {
  cwd: root,
  stdio: "inherit",
  shell: true,
  env: { ...process.env, DESKTOP_BUILD: "1" },
});

if (build.status !== 0) {
  process.exit(build.status ?? 1);
}

// The standalone server needs the static chunks and public files next to it
// (see the Next.js self-hosting docs).
const standalone = path.join(root, ".next", "standalone");

fs.cpSync(path.join(root, ".next", "static"), path.join(standalone, ".next", "static"), {
  recursive: true,
});
fs.cpSync(path.join(root, "public"), path.join(standalone, "public"), { recursive: true });

// Ship the runtime config with the bundle so the desktop app always boots
// its own local server instead of depending on the network. This is what
// makes the app genuinely offline-first: the shell, the encrypted task
// mirror and the sync outbox all live on this device.
//
// Only public values are bundled. SUPABASE_SERVICE_ROLE_KEY must never be
// added here: anyone can unpack the installer and read it.
// Next copies .env files into the standalone output; remove them all so only
// the filtered copy written below can ship.
for (const name of fs.readdirSync(standalone)) {
  if (name === ".env" || name.startsWith(".env.")) {
    fs.rmSync(path.join(standalone, name), { force: true });
  }
}

const envFile = path.join(root, ".env.local");
if (fs.existsSync(envFile)) {
  const SAFE_KEYS = new Set([
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "NEXT_PUBLIC_SITE_URL",
    "NEXT_PUBLIC_VAPID_PUBLIC_KEY",
    "APP_TIMEZONE",
    "MAIL_FROM",
  ]);
  const lines = fs.readFileSync(envFile, "utf8").split(/\r?\n/);
  const safe = lines.filter((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return true;
    const key = trimmed.split("=")[0].trim();
    return SAFE_KEYS.has(key);
  });
  fs.writeFileSync(path.join(standalone, ".env.local"), safe.join("\n"));
  console.log("bundled desktop-safe runtime config (.env.local, anon key only)");
} else {
  console.log("! no .env.local found - bundled server will have no Supabase config");
}

// Turbopack traces external packages as relative symlinks (e.g. nodemailer).
// electron-builder copies links verbatim and 7-Zip then fails on them, so
// every link inside the bundle is replaced with a real copy of its target.
function dereferenceLinks(dir) {
  let fixed = 0;

  function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);

      if (entry.isSymbolicLink()) {
        const target = path.resolve(path.dirname(full), fs.readlinkSync(full));

        fs.rmSync(full, { force: true });

        if (fs.existsSync(target)) {
          fs.cpSync(target, full, { recursive: true, dereference: true });
          fixed += 1;
        }
        continue;
      }

      if (entry.isDirectory()) {
        walk(full);
      }
    }
  }

  walk(dir);
  return fixed;
}

const links = dereferenceLinks(standalone);
console.log("dereferenced " + links + " symlink(s) in the bundle");

// Guard: the standalone server cannot boot without its traced dependencies.
// electron-builder filters node_modules out of extraResources unless the
// entry carries an explicit "filter", and a bundle without them fails at
// runtime with MODULE_NOT_FOUND - which shows up as a dead desktop app.
if (!fs.existsSync(path.join(standalone, "node_modules"))) {
  console.error("! the standalone bundle has no node_modules - the desktop server cannot boot");
  process.exit(1);
}

if (!fs.existsSync(path.join(standalone, "server.js"))) {
  console.error("! the standalone bundle has no server.js");
  process.exit(1);
}

// Assemble the folder electron-builder ships as resources/web.
//
// electron-builder refuses to copy a copy-source's ROOT node_modules
// (app-builder-lib's filter drops "node_modules" outright), and the Next.js
// standalone server cannot boot without its traced dependencies. So the
// bundle is staged one level down, in resources/web/app, where the
// node_modules folder is nested and therefore copied.
const staged = path.join(root, "desktop", "resources", "web", "app");

fs.rmSync(path.join(root, "desktop", "resources", "web"), { recursive: true, force: true });
fs.mkdirSync(staged, { recursive: true });
fs.cpSync(standalone, staged, { recursive: true, dereference: true });

console.log("desktop bundle staged at " + path.relative(root, staged));
console.log("standalone bundle ready at " + path.relative(root, standalone));
console.log("  next: cd desktop && npm start");
