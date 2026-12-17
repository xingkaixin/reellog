import path from "node:path";
import { fileURLToPath } from "node:url";
import { isNull, isNotNull, and } from "drizzle-orm";
import { openSqlite } from "../db/client.js";
import { media } from "../db/schema.js";
import { TmdbClient } from "./client.js";
import { enrichMediaRow } from "./enrich.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../../../..");
const dbPath = process.env.REEL_DB_PATH
  ? path.resolve(rootDir, process.env.REEL_DB_PATH)
  : path.resolve(rootDir, "data/reellog.db");

const apiKey = process.env.TMDB_API_KEY || "";
const forceAll = process.argv.includes("--all");
const concurrency = 6;

async function main() {
  const tmdb = new TmdbClient(apiKey);
  const { sqlite, db } = openSqlite(dbPath);

  const rows = forceAll
    ? db.select({ id: media.id, title: media.title, mediaType: media.mediaType, tmdbId: media.tmdbId }).from(media).where(isNotNull(media.tmdbId)).all()
    : db
        .select({ id: media.id, title: media.title, mediaType: media.mediaType, tmdbId: media.tmdbId })
        .from(media)
        .where(and(isNotNull(media.tmdbId), isNull(media.metadataSyncedAt)))
        .all();

  console.log(`Starting TMDB sync for ${rows.length} items (concurrency=${concurrency})...`);

  let cursor = 0;
  let ok = 0;
  let seasonsTotal = 0;
  const failures: Array<{ id: number; title: string; tmdbId: number | null; error: string }> = [];

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= rows.length) break;
      const item = rows[idx]!;
      try {
        const res = await enrichMediaRow(db, sqlite, tmdb, item.id);
        ok++;
        seasonsTotal += res.seasonsFetched;
        if (ok % 50 === 0 || ok === rows.length) {
          console.log(`Progress: ${ok}/${rows.length} synced (${failures.length} failed)`);
        }
      } catch (err) {
        failures.push({
          id: item.id,
          title: item.title,
          tmdbId: item.tmdbId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  sqlite.close();

  console.log(
    JSON.stringify(
      {
        total: rows.length,
        synced: ok,
        seasonsFetched: seasonsTotal,
        failedCount: failures.length,
        failures: failures.slice(0, 20),
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
