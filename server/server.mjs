// Serves the dashboard and keeps the one shared copy of its data, so every
// device that opens the page sees the same walks, settings and expedition.
//
//   GET  /api/sync    says that this is a storage service, nothing else
//   POST /api/sync    send this device's copy, get back the two combined
//   GET  /health      200 while the service runs
//   anything else     a file of the page
//
// It has no sign-in. Run it on a home network or VPN, or behind a proxy that asks for one.
//
// PORT (8080), PAD_SITE (the page's files) and PAD_DATA (./data) can be set in
// the environment. The copy lives in state.json in the data folder. Each day's first change also leaves a
// dated copy in its backup folder (the last 30 are kept).
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
// The page's files: ./site when deployed beside this file, the repository's web folder otherwise.
const SITE = resolve(process.env.PAD_SITE ?? (existsSync(join(here, "site")) ? join(here, "site") : join(here, "..", "web")));
// The merge rules are the page's own file, so the two cannot disagree. They are
// read once: restart the service after updating the page.
const { emptyCopy, merge, readCopy } = await import(pathToFileURL(join(SITE, "sync.js")).href);
const DATA = resolve(process.env.PAD_DATA ?? join(here, "data"));
const PORT = Number(process.env.PORT ?? 8080);
const STATE = join(DATA, "state.json");
const BACKUPS = join(DATA, "backup");
const KEPT_BACKUPS = 30;
const MAX_BODY = 8 * 1024 * 1024;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".css": "text/css; charset=utf-8",
};

mkdirSync(BACKUPS, { recursive: true });

function stored() {
  if (!existsSync(STATE)) return emptyCopy();
  const copy = readCopy(JSON.parse(readFileSync(STATE, "utf8")));
  // An unreadable file must stop the service: carrying on would overwrite it.
  if (!copy) throw new Error(`${STATE} is not a copy this service understands`);
  return copy;
}

let copy = stored();

function keep(next) {
  const text = JSON.stringify(next);
  if (text === JSON.stringify(copy)) return;
  const today = join(BACKUPS, `state-${new Date().toISOString().slice(0, 10)}.json`);
  if (existsSync(STATE) && !existsSync(today)) {
    copyFileSync(STATE, today);
    const old = readdirSync(BACKUPS).filter((name) => name.startsWith("state-")).sort();
    for (const name of old.slice(0, Math.max(0, old.length - KEPT_BACKUPS))) rmSync(join(BACKUPS, name));
  }
  // Written beside the real file, then swapped in, so a crash cannot leave half a file.
  writeFileSync(`${STATE}.tmp`, text);
  renameSync(`${STATE}.tmp`, STATE);
  copy = next;
}

function send(res, status, body, type = "text/plain; charset=utf-8") {
  res.writeHead(status, { "content-type": type, "cache-control": "no-cache" });
  res.end(body);
}

const json = (res, status, value) => send(res, status, JSON.stringify(value), "application/json");

function body(req) {
  return new Promise((done, fail) => {
    const parts = [];
    let size = 0;
    req.on("data", (part) => {
      size += part.length;
      if (size > MAX_BODY) {
        fail(new Error("too large"));
        req.destroy();
      } else {
        parts.push(part);
      }
    });
    req.on("end", () => done(Buffer.concat(parts).toString("utf8")));
    req.on("error", fail);
  });
}

function file(req, res, path) {
  let target = normalize(join(SITE, decodeURIComponent(path)));
  if (target !== SITE && !target.startsWith(SITE + sep)) return send(res, 404, "Not found");
  if (existsSync(target) && statSync(target).isDirectory()) target = join(target, "index.html");
  if (!existsSync(target) || !statSync(target).isFile()) return send(res, 404, "Not found");
  res.writeHead(200, {
    "content-type": TYPES[extname(target)] ?? "application/octet-stream",
    // The page must always be checked against this server: an update has to show up at once.
    "cache-control": "no-cache",
  });
  res.end(req.method === "HEAD" ? undefined : readFileSync(target));
}

createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, "http://pad");
    if (pathname === "/health") return send(res, 200, "OK");
    // How the page finds out that this is a storage service, before it sends anything.
    if (pathname === "/api/sync" && req.method === "GET") return json(res, 200, { storage: "padwalk" });
    if (pathname === "/api/sync" && req.method === "POST") {
      // Only the page this service serves may call it: a form on some other
      // site, opened in a browser on the same network, must not reach the data.
      const origin = req.headers.origin;
      const ours = !origin || new URL(origin).host === req.headers.host;
      if (!ours || !/^application\/json\b/.test(req.headers["content-type"] ?? "")) return json(res, 403, { error: "not from this page" });
      let theirs;
      try {
        theirs = readCopy(JSON.parse(await body(req)));
      } catch {
        theirs = null;
      }
      if (!theirs) return json(res, 400, { error: "not a copy this service understands" });
      // A device with its clock in the future would otherwise win every later change.
      const now = Date.now();
      for (const at of ["profileAt", "expeditionAt"]) theirs[at] = Math.min(theirs[at], now);
      keep(merge(copy, theirs));
      return json(res, 200, copy);
    }
    if (pathname.startsWith("/api/")) return json(res, 404, { error: "no such call" });
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");
    return file(req, res, pathname);
  } catch (err) {
    console.error(err);
    return send(res, 500, "Something went wrong");
  }
}).listen(PORT, () => console.log(`pad: serving ${SITE}, data in ${DATA}, port ${PORT}`));
