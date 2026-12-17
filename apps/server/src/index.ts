import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { openSqlite, TmdbClient } from "@reellog/core";
import { createApp } from "./app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../../..");

const dbPath = process.env.REEL_DB_PATH
  ? path.resolve(rootDir, process.env.REEL_DB_PATH)
  : path.resolve(rootDir, "data/reellog.db");

const host = process.env.REEL_API_HOST || "127.0.0.1";
const port = Number(process.env.REEL_API_PORT || "4310");
const apiToken = (process.env.REEL_API_TOKEN || "").trim() || undefined;
const tmdbKey = (process.env.TMDB_API_KEY || "").trim();

const { sqlite, db } = openSqlite(dbPath);
const tmdb = tmdbKey ? new TmdbClient(tmdbKey) : null;

const app = createApp({ db, sqlite, tmdb, apiToken });

// Serve built SPA static assets when apps/web/dist exists
const webDistDir = path.resolve(rootDir, "apps/web/dist");
if (fs.existsSync(webDistDir)) {
  app.use("/*", serveStatic({ root: path.relative(process.cwd(), webDistDir) }));
  app.get("*", (c) => {
    const indexHtml = fs.readFileSync(path.join(webDistDir, "index.html"), "utf8");
    return c.html(indexHtml);
  });
}

serve({ fetch: app.fetch, hostname: host, port }, (info) => {
  console.log(`ReelLog server listening on http://${info.address}:${info.port} (db: ${dbPath})`);
});
