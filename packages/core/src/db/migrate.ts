import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { openSqlite } from "./client.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultDbPath = path.resolve(__dirname, "../../../../data/reellog.db");
const migrationsFolder = path.resolve(__dirname, "../../drizzle");

const dbPath = process.env.REEL_DB_PATH || defaultDbPath;
const { sqlite, db } = openSqlite(dbPath);

migrate(db, { migrationsFolder });
sqlite.close();

console.log(`Migrated SQLite database at ${dbPath}`);
