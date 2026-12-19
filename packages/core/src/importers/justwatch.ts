import fs from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { openSqlite } from "../db/client.js";
import {
  episodes,
  media,
  seasons,
  sourceLinks,
  syncRuns,
  userLibrary,
  watchEvents,
  type LibraryStatus,
  type MediaType,
} from "../db/schema.js";

interface JwEntry {
  createdAt?: string | null;
}

interface JwNode {
  id: string;
  objectId: number;
  objectType: "MOVIE" | "SHOW";
  content?: {
    title?: string | null;
    originalTitle?: string | null;
    fullPath?: string | null;
    originalReleaseYear?: number | null;
    externalIds?: {
      tmdbId?: string | number | null;
      imdbId?: string | null;
    } | null;
  } | null;
  likelistEntry?: JwEntry | null;
  watchlistEntryV2?: JwEntry | null;
  seenlistEntry?: JwEntry | null;
  totalSeasonCount?: number | null;
  seenState?: {
    progress?: number | null;
    seenEpisodeCount?: number | null;
    releasedEpisodeCount?: number | null;
    caughtUp?: boolean | null;
  } | null;
}

interface JwEpisode {
  id: string;
  content?: {
    seasonNumber?: number | null;
    episodeNumber?: number | null;
    title?: string | null;
  } | null;
  seenlistEntry?: JwEntry | null;
}

interface JwSeason {
  id: string;
  content?: {
    seasonNumber?: number | null;
    title?: string | null;
  } | null;
  episodes?: JwEpisode[] | null;
}

interface JwExport {
  exportedAt: string;
  seenlist: JwNode[];
  watchlist: JwNode[];
  likelist: JwNode[];
  tracking?: {
    continueWatching?: JwNode[];
    caughtUp?: JwNode[];
    notStarted?: JwNode[];
  };
  episodesByShow: Record<string, JwSeason[]>;
}

function parseTmdbId(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function deriveStatus(node: JwNode, inSeenlist: boolean, inWatchlist: boolean): LibraryStatus {
  if (node.objectType === "MOVIE") {
    if (inSeenlist || node.seenlistEntry) return "watched";
    return "watchlist";
  }

  const seenCount = node.seenState?.seenEpisodeCount ?? 0;
  const releasedCount = node.seenState?.releasedEpisodeCount ?? 0;
  const caughtUp = Boolean(node.seenState?.caughtUp);

  if (seenCount > 0) {
    if (caughtUp || (releasedCount > 0 && seenCount >= releasedCount)) {
      return "watched";
    }
    return "watching";
  }
  if (inSeenlist) return "watched";
  if (inWatchlist) return "watchlist";
  return "watched";
}

function earliestIso(values: Array<string | null | undefined>, fallback: string): string {
  const valid = values.filter((v): v is string => Boolean(v)).sort();
  return valid[0] ?? fallback;
}

function latestIso(values: Array<string | null | undefined>): string | null {
  const valid = values.filter((v): v is string => Boolean(v)).sort();
  return valid[valid.length - 1] ?? null;
}

export function importJustWatchFile(exportPath: string, dbPath: string) {
  const raw = JSON.parse(fs.readFileSync(exportPath, "utf8")) as JwExport;
  const { sqlite, db } = openSqlite(dbPath);
  const now = new Date().toISOString();

  const trackingContinue = raw.tracking?.continueWatching ?? [];
  const trackingCaughtUp = raw.tracking?.caughtUp ?? [];
  const trackingNotStarted = raw.tracking?.notStarted ?? [];

  const seenIds = new Set([...raw.seenlist.map((n) => n.id), ...trackingCaughtUp.map((n) => n.id)]);
  const watchIds = new Set([
    ...raw.watchlist.map((n) => n.id),
    ...trackingNotStarted.map((n) => n.id),
  ]);
  const likeIds = new Set(raw.likelist.map((n) => n.id));

  // Merge unique nodes across all lists, preferring richer fields when present
  const nodeMap = new Map<string, JwNode>();
  for (const list of [
    trackingNotStarted,
    raw.watchlist,
    raw.likelist,
    trackingContinue,
    trackingCaughtUp,
    raw.seenlist,
  ]) {
    for (const node of list) {
      const prev = nodeMap.get(node.id);
      if (!prev) {
        nodeMap.set(node.id, node);
      } else {
        nodeMap.set(node.id, {
          ...prev,
          ...node,
          likelistEntry: node.likelistEntry ?? prev.likelistEntry,
          watchlistEntryV2: node.watchlistEntryV2 ?? prev.watchlistEntryV2,
          seenlistEntry: node.seenlistEntry ?? prev.seenlistEntry,
          seenState: node.seenState ?? prev.seenState,
        });
      }
    }
  }

  const run = db
    .insert(syncRuns)
    .values({
      provider: "justwatch",
      startedAt: now,
      status: "running",
    })
    .returning()
    .get();

  let addedMedia = 0;
  let updatedMedia = 0;
  let addedEvents = 0;
  let missingTmdbCount = 0;
  const statusCounts: Record<LibraryStatus, number> = {
    none: 0,
    watched: 0,
    watching: 0,
    watchlist: 0,
    dropped: 0,
  };
  let likedCount = 0;

  try {
    sqlite.transaction(() => {
      for (const node of nodeMap.values()) {
        const mediaType: MediaType = node.objectType === "MOVIE" ? "movie" : "tv";
        const tmdbId = parseTmdbId(node.content?.externalIds?.tmdbId);
        const imdbId = node.content?.externalIds?.imdbId || null;
        if (!tmdbId) missingTmdbCount++;

        const title = node.content?.title || node.content?.originalTitle || node.id;
        const originalTitle = node.content?.originalTitle || null;
        const releaseYear = node.content?.originalReleaseYear;
        const releaseDate = releaseYear ? String(releaseYear) : null;
        const fullPath = node.content?.fullPath || null;
        const externalUrl = fullPath ? `https://www.justwatch.com${fullPath}` : null;

        // 1. Find existing media by source_links or (media_type, tmdb_id)
        const existingLink = db
          .select()
          .from(sourceLinks)
          .where(and(eq(sourceLinks.provider, "justwatch"), eq(sourceLinks.externalId, node.id)))
          .get();

        let mediaRow = existingLink
          ? db.select().from(media).where(eq(media.id, existingLink.mediaId)).get()
          : undefined;

        if (!mediaRow && tmdbId !== null) {
          mediaRow = db
            .select()
            .from(media)
            .where(and(eq(media.mediaType, mediaType), eq(media.tmdbId, tmdbId)))
            .get();
        }

        if (!mediaRow) {
          mediaRow = db
            .insert(media)
            .values({
              mediaType,
              tmdbId,
              imdbId,
              title,
              originalTitle,
              releaseDate,
              seasonCount: mediaType === "tv" ? (node.totalSeasonCount ?? null) : null,
              episodeCount: mediaType === "tv" ? (node.seenState?.releasedEpisodeCount ?? null) : null,
              metadataSyncedAt: null,
            })
            .returning()
            .get();
          addedMedia++;
        } else {
          db.update(media)
            .set({
              tmdbId: mediaRow.tmdbId ?? tmdbId,
              imdbId: mediaRow.imdbId ?? imdbId,
              seasonCount: mediaRow.seasonCount ?? (mediaType === "tv" ? (node.totalSeasonCount ?? null) : null),
            })
            .where(eq(media.id, mediaRow.id))
            .run();
          updatedMedia++;
        }

        const mediaId = mediaRow.id;

        // 2. Upsert source_links
        if (!existingLink) {
          db.insert(sourceLinks)
            .values({
              mediaId,
              provider: "justwatch",
              externalId: node.id,
              externalUrl,
              lastSyncedAt: now,
            })
            .onConflictDoNothing()
            .run();
        } else {
          db.update(sourceLinks)
            .set({ externalUrl, lastSyncedAt: now })
            .where(eq(sourceLinks.id, existingLink.id))
            .run();
        }

        // 3. Collect watch events (movie or per-episode)
        const watchTimestamps: Array<string | null | undefined> = [];

        if (mediaType === "movie" && (seenIds.has(node.id) || node.seenlistEntry)) {
          const watchedAt = node.seenlistEntry?.createdAt ?? null;
          if (watchedAt) watchTimestamps.push(watchedAt);

          const res = db
            .insert(watchEvents)
            .values({
              mediaId,
              episodeId: null,
              watchedAt,
              source: "justwatch",
              sourceEventKey: `jw:movie:${node.id}`,
              createdAt: now,
            })
            .onConflictDoNothing()
            .run();
          if (res.changes > 0) addedEvents++;
        }

        if (mediaType === "tv") {
          const showSeasons = raw.episodesByShow[node.id] || [];
          for (const s of showSeasons) {
            const seasonNumber = s.content?.seasonNumber;
            if (seasonNumber === null || seasonNumber === undefined) continue;

            const seasonEpisodes = s.episodes || [];
            let seasonRow = db
              .select()
              .from(seasons)
              .where(and(eq(seasons.mediaId, mediaId), eq(seasons.seasonNumber, seasonNumber)))
              .get();

            if (!seasonRow) {
              seasonRow = db
                .insert(seasons)
                .values({
                  mediaId,
                  seasonNumber,
                  name: s.content?.title || `第 ${seasonNumber} 季`,
                  episodeCount: seasonEpisodes.length,
                })
                .returning()
                .get();
            }

            for (const ep of seasonEpisodes) {
              const epNum = ep.content?.episodeNumber;
              if (epNum === null || epNum === undefined) continue;

              let epRow = db
                .select()
                .from(episodes)
                .where(
                  and(
                    eq(episodes.mediaId, mediaId),
                    eq(episodes.seasonNumber, seasonNumber),
                    eq(episodes.episodeNumber, epNum)
                  )
                )
                .get();

              if (!epRow) {
                epRow = db
                  .insert(episodes)
                  .values({
                    mediaId,
                    seasonId: seasonRow.id,
                    seasonNumber,
                    episodeNumber: epNum,
                    name: ep.content?.title || `第 ${epNum} 集`,
                  })
                  .returning()
                  .get();
              }

              if (ep.seenlistEntry) {
                const watchedAt = ep.seenlistEntry.createdAt ?? null;
                if (watchedAt) watchTimestamps.push(watchedAt);

                const res = db
                  .insert(watchEvents)
                  .values({
                    mediaId,
                    episodeId: epRow.id,
                    watchedAt,
                    source: "justwatch",
                    sourceEventKey: `jw:ep:${ep.id}`,
                    createdAt: now,
                  })
                  .onConflictDoNothing()
                  .run();
                if (res.changes > 0) addedEvents++;
              }
            }
          }
        }

        // 4. Upsert user_library
        const status = deriveStatus(node, seenIds.has(node.id), watchIds.has(node.id));
        const liked = Boolean(node.likelistEntry || likeIds.has(node.id));
        statusCounts[status]++;
        if (liked) likedCount++;

        const firstWatchedAt =
          watchTimestamps.filter((v): v is string => Boolean(v)).sort()[0] ?? null;
        const lastWatchedAt = latestIso(watchTimestamps);
        const addedAt = earliestIso(
          [
            node.watchlistEntryV2?.createdAt,
            node.seenlistEntry?.createdAt,
            node.likelistEntry?.createdAt,
            firstWatchedAt,
          ],
          now
        );

        const existingLib = db
          .select()
          .from(userLibrary)
          .where(eq(userLibrary.mediaId, mediaId))
          .get();

        if (!existingLib) {
          db.insert(userLibrary)
            .values({
              mediaId,
              status,
              liked,
              firstWatchedAt,
              lastWatchedAt,
              addedAt,
              updatedAt: now,
            })
            .run();
        } else {
          db.update(userLibrary)
            .set({
              status,
              liked: existingLib.liked || liked,
              firstWatchedAt: existingLib.firstWatchedAt ?? firstWatchedAt,
              lastWatchedAt: lastWatchedAt ?? existingLib.lastWatchedAt,
              updatedAt: now,
            })
            .where(eq(userLibrary.mediaId, mediaId))
            .run();
        }
      }
    })();

    db.update(syncRuns)
      .set({
        finishedAt: new Date().toISOString(),
        addedCount: addedMedia,
        eventsCount: addedEvents,
        status: "success",
      })
      .where(eq(syncRuns.id, run.id))
      .run();

    return {
      totalUniqueTitles: nodeMap.size,
      addedMedia,
      updatedMedia,
      addedEvents,
      missingTmdbCount,
      statusCounts,
      likedCount,
    };
  } catch (err) {
    db.update(syncRuns)
      .set({
        finishedAt: new Date().toISOString(),
        status: "failed",
        errorMessage: err instanceof Error ? err.message : String(err),
      })
      .where(eq(syncRuns.id, run.id))
      .run();
    throw err;
  } finally {
    sqlite.close();
  }
}

// CLI entry: tsx src/importers/justwatch.ts <export.json> [dbPath]
if (process.argv[1] && path.resolve(process.argv[1]).endsWith("justwatch.ts")) {
  const exportFile = process.argv[2];
  if (!exportFile) {
    console.error("Usage: tsx src/importers/justwatch.ts <justwatch-export.json> [dbPath]");
    process.exit(1);
  }
  const dbPath =
    process.argv[3] ||
    process.env.REEL_DB_PATH ||
    path.resolve(process.cwd(), "../../data/reellog.db");
  const summary = importJustWatchFile(exportFile, dbPath);
  console.log(JSON.stringify(summary, null, 2));
}
