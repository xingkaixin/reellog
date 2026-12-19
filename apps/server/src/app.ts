import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  TmdbClient,
  enrichMediaRow,
  ensureMediaFromTmdb,
  episodes,
  genres,
  keywords,
  media,
  mediaCredits,
  mediaGenres,
  mediaKeywords,
  mediaTags,
  notes,
  people,
  seasons,
  sourceLinks,
  syncRuns,
  tags,
  userLibrary,
  watchEvents,
  type LibraryStatus,
  type MediaType,
  type ReelDb,
  type SqliteDatabase,
  type WatchSource,
} from "@reellog/core";

export interface AppDeps {
  db: ReelDb;
  sqlite: SqliteDatabase;
  tmdb: TmdbClient | null;
  apiToken?: string;
}

const VALID_SOURCES = new Set<WatchSource>(["manual", "plex", "justwatch", "letterboxd"]);

interface NextEpisodeSummary {
  id: number;
  seasonNumber: number;
  episodeNumber: number;
  name: string;
  overview: string | null;
  stillPath: string | null;
  runtimeMinutes: number | null;
}

interface TvProgressSummary {
  watchedEpisodes: number;
  totalEpisodes: number;
  nextEpisode: NextEpisodeSummary | null;
}

const VALID_STATUSES = new Set<LibraryStatus>(["none", "watchlist", "watching", "watched", "dropped"]);
const MOVIE_STATUSES = new Set<LibraryStatus>(["none", "watchlist", "watched"]);
const SESSION_COOKIE = "reellog_session";

function isValidStatusForMedia(mediaType: MediaType, status: LibraryStatus): boolean {
  return mediaType === "movie" ? MOVIE_STATUSES.has(status) : VALID_STATUSES.has(status);
}

function isInactiveStatus(status: LibraryStatus): boolean {
  return status === "none" || status === "dropped";
}

function hasPersonalRecords(db: ReelDb, mediaId: number): boolean {
  const hasEvent = db
    .select({ id: watchEvents.id })
    .from(watchEvents)
    .where(eq(watchEvents.mediaId, mediaId))
    .limit(1)
    .get();
  if (hasEvent) return true;
  const hasNote = db
    .select({ id: notes.id })
    .from(notes)
    .where(eq(notes.mediaId, mediaId))
    .limit(1)
    .get();
  if (hasNote) return true;
  const hasTag = db
    .select({ tagId: mediaTags.tagId })
    .from(mediaTags)
    .where(eq(mediaTags.mediaId, mediaId))
    .limit(1)
    .get();
  return Boolean(hasTag);
}

function tokenMatches(candidate: string | undefined, expected: string): boolean {
  if (!candidate) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function recomputeWatchSummary(
  db: ReelDb,
  mediaId: number,
  autoUpdateTvStatus = true,
  resumeDropped = false
) {
  const m = db.select().from(media).where(eq(media.id, mediaId)).get();
  const lib = db.select().from(userLibrary).where(eq(userLibrary.mediaId, mediaId)).get();
  if (!m || !lib) return;

  const events = db
    .select()
    .from(watchEvents)
    .where(eq(watchEvents.mediaId, mediaId))
    .all();

  const dated = events
    .map((e) => e.watchedAt)
    .filter((d): d is string => Boolean(d))
    .sort();

  const firstWatchedAt = dated[0] ?? lib.firstWatchedAt;
  const lastWatchedAt = dated[dated.length - 1] ?? lib.lastWatchedAt;

  let nextStatus: LibraryStatus = lib.status;
  if (m.mediaType === "tv" && autoUpdateTvStatus && (!isInactiveStatus(lib.status) || resumeDropped)) {
    const regularEps = db
      .select({ id: episodes.id, airDate: episodes.airDate })
      .from(episodes)
      .where(and(eq(episodes.mediaId, mediaId), sql`${episodes.seasonNumber} > 0`))
      .all();

    const watchedEpIds = new Set(
      events.map((e) => e.episodeId).filter((id): id is number => id !== null)
    );
    const today = new Date().toISOString().slice(0, 10);
    const releasedRegular = regularEps.filter((e) => !e.airDate || e.airDate <= today);
    const watchedRegularCount = regularEps.filter((e) => watchedEpIds.has(e.id)).length;

    if (watchedRegularCount > 0) {
      if (releasedRegular.length > 0 && watchedRegularCount >= releasedRegular.length) {
        nextStatus = "watched";
      } else {
        nextStatus = "watching";
      }
    } else if (lib.status === "watching") {
      nextStatus = "watchlist";
    }
  }

  db.update(userLibrary)
    .set({
      status: nextStatus,
      firstWatchedAt,
      lastWatchedAt,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(userLibrary.mediaId, mediaId))
    .run();
}

function getTvProgressMap(db: ReelDb, tvMediaIds: number[]): Map<number, TvProgressSummary> {
  const map = new Map<number, TvProgressSummary>();

  if (tvMediaIds.length === 0) return map;

  const epRows = db
    .select()
    .from(episodes)
    .where(and(inArray(episodes.mediaId, tvMediaIds), sql`${episodes.seasonNumber} > 0`))
    .orderBy(asc(episodes.seasonNumber), asc(episodes.episodeNumber))
    .all();

  const evRows = db
    .select({ mediaId: watchEvents.mediaId, episodeId: watchEvents.episodeId })
    .from(watchEvents)
    .where(and(inArray(watchEvents.mediaId, tvMediaIds), isNotNull(watchEvents.episodeId)))
    .all();

  const watchedByMedia = new Map<number, Set<number>>();
  for (const ev of evRows) {
    if (ev.episodeId === null) continue;
    let set = watchedByMedia.get(ev.mediaId);
    if (!set) {
      set = new Set();
      watchedByMedia.set(ev.mediaId, set);
    }
    set.add(ev.episodeId);
  }

  const epsByMedia = new Map<number, typeof epRows>();
  for (const ep of epRows) {
    let list = epsByMedia.get(ep.mediaId);
    if (!list) {
      list = [];
      epsByMedia.set(ep.mediaId, list);
    }
    list.push(ep);
  }

  const today = new Date().toISOString().slice(0, 10);
  for (const mediaId of tvMediaIds) {
    const list = epsByMedia.get(mediaId) || [];
    const watchedSet = watchedByMedia.get(mediaId) || new Set<number>();
    const released = list.filter((e) => !e.airDate || e.airDate <= today);
    const basis = released.length > 0 ? released : list;
    const watchedCount = list.filter((e) => watchedSet.has(e.id)).length;
    const next = basis.find((e) => !watchedSet.has(e.id)) ?? null;

    map.set(mediaId, {
      watchedEpisodes: watchedCount,
      totalEpisodes: basis.length,
      nextEpisode: next
        ? {
            id: next.id,
            seasonNumber: next.seasonNumber,
            episodeNumber: next.episodeNumber,
            name: next.name,
            overview: next.overview,
            stillPath: next.stillPath,
            runtimeMinutes: next.runtimeMinutes,
          }
        : null,
    });
  }

  return map;
}

function getMediaDetailPayload(db: ReelDb, mediaId: number) {
  const m = db.select().from(media).where(eq(media.id, mediaId)).get();
  if (!m) return null;

  const lib = db.select().from(userLibrary).where(eq(userLibrary.mediaId, mediaId)).get() ?? null;

  const genreRows = db
    .select({ id: genres.id, name: genres.name })
    .from(mediaGenres)
    .innerJoin(genres, eq(genres.id, mediaGenres.genreId))
    .where(eq(mediaGenres.mediaId, mediaId))
    .all();

  const keywordRows = db
    .select({ id: keywords.id, name: keywords.name })
    .from(mediaKeywords)
    .innerJoin(keywords, eq(keywords.id, mediaKeywords.keywordId))
    .where(eq(mediaKeywords.mediaId, mediaId))
    .all();

  const creditRows = db
    .select({
      id: people.id,
      name: people.name,
      profilePath: people.profilePath,
      roleType: mediaCredits.roleType,
      characterName: mediaCredits.characterName,
      displayOrder: mediaCredits.displayOrder,
    })
    .from(mediaCredits)
    .innerJoin(people, eq(people.id, mediaCredits.personId))
    .where(eq(mediaCredits.mediaId, mediaId))
    .orderBy(asc(mediaCredits.displayOrder))
    .all();

  const tagRows = db
    .select({ id: tags.id, name: tags.name })
    .from(mediaTags)
    .innerJoin(tags, eq(tags.id, mediaTags.tagId))
    .where(eq(mediaTags.mediaId, mediaId))
    .orderBy(asc(tags.name))
    .all();

  const noteRows = db
    .select()
    .from(notes)
    .where(eq(notes.mediaId, mediaId))
    .orderBy(desc(notes.createdAt), desc(notes.id))
    .all();

  const eventRows = db
    .select()
    .from(watchEvents)
    .where(eq(watchEvents.mediaId, mediaId))
    .orderBy(desc(watchEvents.watchedAt), desc(watchEvents.id))
    .all();

  const linkRows = db
    .select()
    .from(sourceLinks)
    .where(eq(sourceLinks.mediaId, mediaId))
    .all();

  let seasonList: Array<{
    id: number;
    seasonNumber: number;
    name: string;
    overview: string | null;
    airDate: string | null;
    posterPath: string | null;
    episodeCount: number;
    watchedCount: number;
    episodes: Array<{
      id: number;
      seasonNumber: number;
      episodeNumber: number;
      name: string;
      overview: string | null;
      airDate: string | null;
      runtimeMinutes: number | null;
      voteAverage: number | null;
      stillPath: string | null;
      watched: boolean;
      watchedAt: string | null;
      eventId: number | null;
      source: string | null;
    }>;
  }> = [];

  let progress: TvProgressSummary = { watchedEpisodes: 0, totalEpisodes: 0, nextEpisode: null };

  if (m.mediaType === "tv") {
    const sRows = db
      .select()
      .from(seasons)
      .where(eq(seasons.mediaId, mediaId))
      .orderBy(asc(seasons.seasonNumber))
      .all();

    const eRows = db
      .select()
      .from(episodes)
      .where(eq(episodes.mediaId, mediaId))
      .orderBy(asc(episodes.seasonNumber), asc(episodes.episodeNumber))
      .all();

    const evByEp = new Map<number, (typeof eventRows)[number]>();
    for (const ev of eventRows) {
      if (ev.episodeId !== null && !evByEp.has(ev.episodeId)) {
        evByEp.set(ev.episodeId, ev);
      }
    }

    const epsBySeason = new Map<number, typeof eRows>();
    for (const ep of eRows) {
      let arr = epsBySeason.get(ep.seasonNumber);
      if (!arr) {
        arr = [];
        epsBySeason.set(ep.seasonNumber, arr);
      }
      arr.push(ep);
    }

    seasonList = sRows.map((s) => {
      const eps = (epsBySeason.get(s.seasonNumber) || []).map((ep) => {
        const ev = evByEp.get(ep.id);
        return {
          id: ep.id,
          seasonNumber: ep.seasonNumber,
          episodeNumber: ep.episodeNumber,
          name: ep.name,
          overview: ep.overview,
          airDate: ep.airDate,
          runtimeMinutes: ep.runtimeMinutes,
          voteAverage: ep.voteAverage,
          stillPath: ep.stillPath,
          watched: Boolean(ev),
          watchedAt: ev?.watchedAt ?? null,
          eventId: ev?.id ?? null,
          source: ev?.source ?? null,
        };
      });
      return {
        id: s.id,
        seasonNumber: s.seasonNumber,
        name: s.name,
        overview: s.overview,
        airDate: s.airDate,
        posterPath: s.posterPath,
        episodeCount: eps.length || s.episodeCount,
        watchedCount: eps.filter((e) => e.watched).length,
        episodes: eps,
      };
    });

    const p = getTvProgressMap(db, [mediaId]).get(mediaId);
    if (p) progress = p;
  }

  return {
    media: m,
    library: lib,
    genres: genreRows,
    keywords: keywordRows,
    credits: creditRows,
    tags: tagRows,
    notes: noteRows,
    watchEvents: m.mediaType === "movie" ? eventRows : eventRows.slice(0, 50),
    sourceLinks: linkRows,
    seasons: seasonList,
    progress: m.mediaType === "tv" ? progress : null,
  };
}

export function createApp({ db, sqlite, tmdb, apiToken }: AppDeps) {
  const app = new Hono();

  app.use("/api/*", cors());

  const isAuthenticated = (c: Parameters<Parameters<typeof app.use>[1]>[0]) => {
    if (!apiToken) return true;
    const auth = c.req.header("authorization") || "";
    const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (tokenMatches(bearer, apiToken)) return true;
    const cookieToken = getCookie(c, SESSION_COOKIE);
    return tokenMatches(cookieToken, apiToken);
  };

  app.get("/api/v1/auth/status", (c) => {
    return c.json({
      authRequired: Boolean(apiToken),
      authenticated: isAuthenticated(c),
    });
  });

  app.post("/api/v1/auth/login", async (c) => {
    if (!apiToken) return c.json({ ok: true, authRequired: false });
    const body = (await c.req.json().catch(() => ({}))) as { token?: string };
    const provided = (body.token || "").trim();
    if (!tokenMatches(provided, apiToken)) {
      return c.json({ error: "口令不正确" }, 401);
    }
    const isHttps =
      c.req.url.startsWith("https://") ||
      c.req.header("x-forwarded-proto") === "https";
    setCookie(c, SESSION_COOKIE, apiToken, {
      httpOnly: true,
      sameSite: "Lax",
      secure: isHttps,
      path: "/",
      maxAge: 60 * 60 * 24 * 90,
    });
    return c.json({ ok: true });
  });

  app.post("/api/v1/auth/logout", (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  if (apiToken) {
    app.use("/api/*", async (c, next) => {
      if (
        c.req.path === "/api/v1/health" ||
        c.req.path.startsWith("/api/v1/auth/")
      ) {
        return next();
      }
      if (!isAuthenticated(c)) {
        return c.json({ error: "Unauthorized" }, 401);
      }
      return next();
    });
  }

  app.get("/api/v1/health", (c) => {
    const counts = sqlite
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM media) AS mediaCount,
          (SELECT COUNT(*) FROM media WHERE metadata_synced_at IS NOT NULL) AS syncedCount,
          (SELECT COUNT(*) FROM user_library) AS libraryCount`
      )
      .get() as { mediaCount: number; syncedCount: number; libraryCount: number };

    const lastSync = db
      .select()
      .from(syncRuns)
      .orderBy(desc(syncRuns.id))
      .limit(1)
      .get();

    return c.json({
      ok: true,
      tmdbConfigured: Boolean(tmdb),
      ...counts,
      lastSync: lastSync ?? null,
    });
  });

  // --- TMDB Live Search & Preview (read-only, never writes to DB) ---
  app.get("/api/v1/tmdb/search", async (c) => {
    if (!tmdb) return c.json({ error: "TMDB_API_KEY not configured" }, 503);
    const q = (c.req.query("q") || "").trim();
    const rawType = c.req.query("type") || "all";
    const type = rawType === "movie" || rawType === "tv" ? rawType : "all";
    if (!q) return c.json({ results: [], totalResults: 0 });

    const { results, totalResults } = await tmdb.searchMulti(q, type);

    const tmdbIds = results.map((r) => r.id);
    const localMap = new Map<string, { id: number; status: LibraryStatus; liked: boolean }>();

    if (tmdbIds.length > 0) {
      const localRows = db
        .select({
          id: media.id,
          mediaType: media.mediaType,
          tmdbId: media.tmdbId,
          status: userLibrary.status,
          liked: userLibrary.liked,
        })
        .from(media)
        .innerJoin(userLibrary, eq(userLibrary.mediaId, media.id))
        .where(inArray(media.tmdbId, tmdbIds))
        .all();

      for (const row of localRows) {
        if (row.tmdbId !== null) {
          localMap.set(`${row.mediaType}:${row.tmdbId}`, {
            id: row.id,
            status: row.status,
            liked: row.liked,
          });
        }
      }
    }

    return c.json({
      totalResults,
      results: results.map((item) => {
        const local = localMap.get(`${item.media_type}:${item.id}`);
        return {
          tmdbId: item.id,
          mediaType: item.media_type,
          title: item.title || item.name || "",
          originalTitle: item.original_title || item.original_name || "",
          overview: item.overview || "",
          releaseDate: item.release_date || item.first_air_date || "",
          posterPath: item.poster_path || null,
          backdropPath: item.backdrop_path || null,
          voteAverage: item.vote_average ?? null,
          inLibrary: Boolean(local),
          localId: local?.id ?? null,
          status: local?.status ?? null,
          liked: local?.liked ?? false,
        };
      }),
    });
  });

  app.get("/api/v1/tmdb/:mediaType/:tmdbId", async (c) => {
    if (!tmdb) return c.json({ error: "TMDB_API_KEY not configured" }, 503);
    const mediaType = c.req.param("mediaType") as MediaType;
    const tmdbId = Number(c.req.param("tmdbId"));
    if ((mediaType !== "movie" && mediaType !== "tv") || !Number.isInteger(tmdbId)) {
      return c.json({ error: "Invalid mediaType or tmdbId" }, 400);
    }

    const existing = db
      .select({ id: media.id, status: userLibrary.status, liked: userLibrary.liked })
      .from(media)
      .innerJoin(userLibrary, eq(userLibrary.mediaId, media.id))
      .where(and(eq(media.mediaType, mediaType), eq(media.tmdbId, tmdbId)))
      .get();

    if (mediaType === "movie") {
      const detail = await tmdb.getMovieDetail(tmdbId);
      return c.json({
        tmdbId: detail.id,
        mediaType: "movie",
        title: detail.title,
        originalTitle: detail.original_title || "",
        overview: detail.overview || "",
        releaseDate: detail.release_date || "",
        runtimeMinutes: detail.runtime ?? null,
        voteAverage: detail.vote_average ?? null,
        posterPath: detail.poster_path || null,
        backdropPath: detail.backdrop_path || null,
        genres: (detail.genres || []).map((g) => g.name),
        directors: (detail.credits?.crew || []).filter((x) => x.job === "Director").map((x) => x.name),
        cast: (detail.credits?.cast || []).slice(0, 6).map((x) => x.name),
        inLibrary: Boolean(existing),
        localId: existing?.id ?? null,
        status: existing?.status ?? null,
        liked: existing?.liked ?? false,
      });
    }

    const detail = await tmdb.getTvDetail(tmdbId);
    return c.json({
      tmdbId: detail.id,
      mediaType: "tv",
      title: detail.name,
      originalTitle: detail.original_name || "",
      overview: detail.overview || "",
      releaseDate: detail.first_air_date || "",
      seasonCount: detail.number_of_seasons ?? null,
      episodeCount: detail.number_of_episodes ?? null,
      voteAverage: detail.vote_average ?? null,
      posterPath: detail.poster_path || null,
      backdropPath: detail.backdrop_path || null,
      genres: (detail.genres || []).map((g) => g.name),
      directors: (detail.created_by || []).map((x) => x.name),
      cast: (detail.credits?.cast || []).slice(0, 6).map((x) => x.name),
      inLibrary: Boolean(existing),
      localId: existing?.id ?? null,
      status: existing?.status ?? null,
      liked: existing?.liked ?? false,
    });
  });

  // --- Library list & spotlight ---
  app.get("/api/v1/library", (c) => {
    const status = c.req.query("status") || "all";
    const type = c.req.query("type") || "all";
    const likedOnly = c.req.query("liked") === "1" || c.req.query("liked") === "true";
    const tag = (c.req.query("tag") || "").trim();
    const q = (c.req.query("q") || "").trim().toLowerCase();
    const sort = c.req.query("sort") || "recent";
    const limit = Math.min(Math.max(Number(c.req.query("limit") || "60"), 1), 600);
    const offset = Math.max(Number(c.req.query("offset") || "0"), 0);

    const allRows = db
      .select({
        id: media.id,
        mediaType: media.mediaType,
        tmdbId: media.tmdbId,
        title: media.title,
        originalTitle: media.originalTitle,
        overview: media.overview,
        releaseDate: media.releaseDate,
        voteAverage: media.voteAverage,
        posterPath: media.posterPath,
        backdropPath: media.backdropPath,
        seasonCount: media.seasonCount,
        episodeCount: media.episodeCount,
        status: userLibrary.status,
        liked: userLibrary.liked,
        firstWatchedAt: userLibrary.firstWatchedAt,
        lastWatchedAt: userLibrary.lastWatchedAt,
        addedAt: userLibrary.addedAt,
        updatedAt: userLibrary.updatedAt,
      })
      .from(media)
      .innerJoin(userLibrary, eq(userLibrary.mediaId, media.id))
      .all();

    const counts = {
      all: allRows.length,
      movie: 0,
      tv: 0,
      watching: 0,
      watchlist: 0,
      watched: 0,
      dropped: 0,
      liked: 0,
    };
    for (const r of allRows) {
      if (r.mediaType === "movie") counts.movie++;
      else counts.tv++;
      if ((type === "movie" || type === "tv") && r.mediaType !== type) continue;
      if (r.status === "watching") counts.watching++;
      else if (r.status === "watchlist") counts.watchlist++;
      else if (r.status === "watched") counts.watched++;
      else if (r.status === "dropped") counts.dropped++;
      if (r.liked) counts.liked++;
    }

    let tagMediaIds: Set<number> | null = null;
    if (tag) {
      const tagged = db
        .select({ mediaId: mediaTags.mediaId })
        .from(mediaTags)
        .innerJoin(tags, eq(tags.id, mediaTags.tagId))
        .where(eq(tags.name, tag))
        .all();
      tagMediaIds = new Set(tagged.map((x) => x.mediaId));
    }

    let filtered = allRows.filter((r) => {
      if (status !== "all" && r.status !== status) return false;
      if ((type === "movie" || type === "tv") && r.mediaType !== type) return false;
      if (likedOnly && !r.liked) return false;
      if (tagMediaIds && !tagMediaIds.has(r.id)) return false;
      if (q) {
        const hay = `${r.title} ${r.originalTitle || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (sort === "release_date") {
        return (b.releaseDate || "").localeCompare(a.releaseDate || "");
      }
      if (sort === "tmdb_rating") {
        return (b.voteAverage || 0) - (a.voteAverage || 0);
      }
      if (sort === "added") {
        return (b.addedAt || "").localeCompare(a.addedAt || "");
      }
      // default: recent activity (lastWatchedAt -> updatedAt -> addedAt)
      const ka = a.lastWatchedAt || a.addedAt || a.updatedAt;
      const kb = b.lastWatchedAt || b.addedAt || b.updatedAt;
      return kb.localeCompare(ka);
    });

    const total = filtered.length;
    const pageRows = filtered.slice(offset, offset + limit);

    const tvIds = pageRows.filter((r) => r.mediaType === "tv").map((r) => r.id);
    const progressMap = getTvProgressMap(db, tvIds);

    const pageIds = pageRows.map((r) => r.id);
    const genresByMedia = new Map<number, string[]>();
    if (pageIds.length > 0) {
      const gRows = db
        .select({ mediaId: mediaGenres.mediaId, name: genres.name })
        .from(mediaGenres)
        .innerJoin(genres, eq(genres.id, mediaGenres.genreId))
        .where(inArray(mediaGenres.mediaId, pageIds))
        .all();
      for (const g of gRows) {
        const list = genresByMedia.get(g.mediaId) || [];
        list.push(g.name);
        genresByMedia.set(g.mediaId, list);
      }
    }

    const allTags = db.select({ id: tags.id, name: tags.name }).from(tags).orderBy(asc(tags.name)).all();

    return c.json({
      total,
      counts,
      tags: allTags,
      items: pageRows.map((r) => ({
        ...r,
        genres: genresByMedia.get(r.id) || [],
        progress: r.mediaType === "tv" ? (progressMap.get(r.id) ?? null) : null,
      })),
    });
  });

  app.get("/api/v1/library/tmdb/:mediaType/:tmdbId", (c) => {
    const mediaType = c.req.param("mediaType") as MediaType;
    const tmdbId = Number(c.req.param("tmdbId"));
    if ((mediaType !== "movie" && mediaType !== "tv") || !Number.isInteger(tmdbId)) {
      return c.json({ error: "Invalid mediaType or tmdbId" }, 400);
    }
    const row = db
      .select({ id: media.id })
      .from(media)
      .where(and(eq(media.mediaType, mediaType), eq(media.tmdbId, tmdbId)))
      .get();
    if (!row) return c.json({ error: "Not found" }, 404);
    const detail = getMediaDetailPayload(db, row.id);
    if (!detail) return c.json({ error: "Not found" }, 404);
    return c.json(detail);
  });

  app.get("/api/v1/library/:id", (c) => {
    const mediaId = Number(c.req.param("id"));
    if (!Number.isInteger(mediaId)) return c.json({ error: "Invalid id" }, 400);
    const detail = getMediaDetailPayload(db, mediaId);
    if (!detail) return c.json({ error: "Not found" }, 404);
    return c.json(detail);
  });

  // --- Idempotent ingest from TMDB + set personal state ---
  app.put("/api/v1/library/tmdb/:mediaType/:tmdbId", async (c) => {
    if (!tmdb) return c.json({ error: "TMDB_API_KEY not configured" }, 503);
    const mediaType = c.req.param("mediaType") as MediaType;
    const tmdbId = Number(c.req.param("tmdbId"));
    if ((mediaType !== "movie" && mediaType !== "tv") || !Number.isInteger(tmdbId)) {
      return c.json({ error: "Invalid mediaType or tmdbId" }, 400);
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      status?: LibraryStatus | null;
      liked?: boolean;
      note?: string;
      tags?: string[];
    };

    const row = await ensureMediaFromTmdb(db, sqlite, tmdb, mediaType, tmdbId);
    const now = new Date().toISOString();

    const normalizedStatus: LibraryStatus | undefined =
      body.status === null ? "none" : body.status;

    if (normalizedStatus !== undefined && !isValidStatusForMedia(mediaType, normalizedStatus)) {
      return c.json({ error: "Invalid status for mediaType" }, 400);
    }

    const existingLib = db.select().from(userLibrary).where(eq(userLibrary.mediaId, row.id)).get();
    const hasNote = Boolean(body.note && body.note.trim());
    const targetStatus: LibraryStatus =
      normalizedStatus ?? existingLib?.status ?? (body.liked || hasNote ? "none" : "watchlist");
    const targetLiked = body.liked !== undefined ? Boolean(body.liked) : (existingLib?.liked ?? false);

    if (isInactiveStatus(targetStatus) && !targetLiked && !hasNote && !hasPersonalRecords(db, row.id)) {
      if (existingLib) {
        db.delete(userLibrary).where(eq(userLibrary.mediaId, row.id)).run();
      }
    } else if (!existingLib) {
      db.insert(userLibrary)
        .values({
          mediaId: row.id,
          status: targetStatus,
          liked: targetLiked,
          firstWatchedAt: targetStatus === "watched" && mediaType === "movie" ? now : null,
          lastWatchedAt: targetStatus === "watched" && mediaType === "movie" ? now : null,
          addedAt: now,
          updatedAt: now,
        })
        .run();
    } else {
      db.update(userLibrary)
        .set({
          status: targetStatus,
          liked: targetLiked,
          updatedAt: now,
        })
        .where(eq(userLibrary.mediaId, row.id))
        .run();
    }

    if (mediaType === "movie" && targetStatus === "watched") {
      const hasEvent = db.select().from(watchEvents).where(eq(watchEvents.mediaId, row.id)).get();
      if (!hasEvent) {
        db.insert(watchEvents)
          .values({
            mediaId: row.id,
            episodeId: null,
            watchedAt: now,
            source: "manual",
            sourceEventKey: null,
            createdAt: now,
          })
          .run();
        recomputeWatchSummary(db, row.id, false);
      }
    }

    if (body.note && body.note.trim()) {
      db.insert(notes)
        .values({
          mediaId: row.id,
          content: body.note.trim(),
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    return c.json(getMediaDetailPayload(db, row.id));
  });

  app.patch("/api/v1/library/:id", async (c) => {
    const mediaId = Number(c.req.param("id"));
    if (!Number.isInteger(mediaId)) return c.json({ error: "Invalid id" }, 400);

    const m = db.select().from(media).where(eq(media.id, mediaId)).get();
    if (!m) return c.json({ error: "Not found" }, 404);
    const lib = db.select().from(userLibrary).where(eq(userLibrary.mediaId, mediaId)).get();

    const body = (await c.req.json().catch(() => ({}))) as {
      status?: LibraryStatus | null;
      liked?: boolean;
    };
    const now = new Date().toISOString();

    const normalizedStatus: LibraryStatus | undefined =
      body.status === null ? "none" : body.status;

    if (normalizedStatus !== undefined && !isValidStatusForMedia(m.mediaType, normalizedStatus)) {
      return c.json({ error: "Invalid status for mediaType" }, 400);
    }

    const nextStatus: LibraryStatus = normalizedStatus ?? lib?.status ?? "none";
    const nextLiked = body.liked !== undefined ? Boolean(body.liked) : (lib?.liked ?? false);

    if (isInactiveStatus(nextStatus) && !nextLiked && !hasPersonalRecords(db, mediaId)) {
      if (lib) {
        db.delete(userLibrary).where(eq(userLibrary.mediaId, mediaId)).run();
      }
      return c.json(getMediaDetailPayload(db, mediaId));
    }

    if (!lib) {
      db.insert(userLibrary)
        .values({
          mediaId,
          status: nextStatus,
          liked: nextLiked,
          firstWatchedAt: nextStatus === "watched" && m.mediaType === "movie" ? now : null,
          lastWatchedAt: nextStatus === "watched" && m.mediaType === "movie" ? now : null,
          addedAt: now,
          updatedAt: now,
        })
        .run();
    } else {
      db.update(userLibrary)
        .set({ status: nextStatus, liked: nextLiked, updatedAt: now })
        .where(eq(userLibrary.mediaId, mediaId))
        .run();
    }

    if (m.mediaType === "movie" && nextStatus === "watched") {
      const hasEvent = db.select().from(watchEvents).where(eq(watchEvents.mediaId, mediaId)).get();
      if (!hasEvent) {
        db.insert(watchEvents)
          .values({
            mediaId,
            episodeId: null,
            watchedAt: now,
            source: "manual",
            createdAt: now,
          })
          .run();
        recomputeWatchSummary(db, mediaId, false);
      }
    }

    return c.json(getMediaDetailPayload(db, mediaId));
  });

  app.delete("/api/v1/library/:id", (c) => {
    const mediaId = Number(c.req.param("id"));
    if (!Number.isInteger(mediaId)) return c.json({ error: "Invalid id" }, 400);
    db.delete(media).where(eq(media.id, mediaId)).run();
    return c.json({ ok: true });
  });

  app.post("/api/v1/library/:id/refresh", async (c) => {
    if (!tmdb) return c.json({ error: "TMDB_API_KEY not configured" }, 503);
    const mediaId = Number(c.req.param("id"));
    if (!Number.isInteger(mediaId)) return c.json({ error: "Invalid id" }, 400);
    await enrichMediaRow(db, sqlite, tmdb, mediaId);
    return c.json(getMediaDetailPayload(db, mediaId));
  });

  // --- Watch events & TV episode check-in ---
  app.post("/api/v1/library/:id/watch", async (c) => {
    const mediaId = Number(c.req.param("id"));
    if (!Number.isInteger(mediaId)) return c.json({ error: "Invalid id" }, 400);

    const m = db.select().from(media).where(eq(media.id, mediaId)).get();
    if (!m) return c.json({ error: "Not found" }, 404);
    const existingLib = db.select().from(userLibrary).where(eq(userLibrary.mediaId, mediaId)).get();
    if (!existingLib) {
      const nowInit = new Date().toISOString();
      db.insert(userLibrary)
        .values({
          mediaId,
          status: m.mediaType === "movie" ? "watched" : "watching",
          liked: false,
          addedAt: nowInit,
          updatedAt: nowInit,
        })
        .run();
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      watchedAt?: string;
      source?: WatchSource;
      sourceEventKey?: string | null;
      seasonNumber?: number;
      episodeNumber?: number;
      all?: boolean;
      next?: boolean;
      toggle?: boolean;
    };
    const now = new Date().toISOString();
    const watchedAt = body.watchedAt || now;
    const source: WatchSource =
      body.source && VALID_SOURCES.has(body.source) ? body.source : "manual";
    const sourceEventKey = body.sourceEventKey?.trim() || null;

    if (m.mediaType === "movie") {
      db.insert(watchEvents)
        .values({
          mediaId,
          episodeId: null,
          watchedAt,
          source,
          sourceEventKey,
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();
      db.update(userLibrary)
        .set({ status: "watched", updatedAt: now })
        .where(eq(userLibrary.mediaId, mediaId))
        .run();
      recomputeWatchSummary(db, mediaId, false);
      return c.json(getMediaDetailPayload(db, mediaId));
    }

    // TV show: mark next unwatched regular episode
    if (body.next) {
      const progress = getTvProgressMap(db, [mediaId]).get(mediaId);
      if (progress?.nextEpisode) {
        db.insert(watchEvents)
          .values({
            mediaId,
            episodeId: progress.nextEpisode.id,
            watchedAt,
            source,
            sourceEventKey,
            createdAt: now,
          })
          .onConflictDoNothing()
          .run();
        recomputeWatchSummary(db, mediaId, true, true);
      }
      return c.json(getMediaDetailPayload(db, mediaId));
    }

    // TV show: mark entire season
    if (body.seasonNumber !== undefined && body.all) {
      const seasonEps = db
        .select()
        .from(episodes)
        .where(and(eq(episodes.mediaId, mediaId), eq(episodes.seasonNumber, body.seasonNumber)))
        .all();

      const existingEvs = db
        .select({ episodeId: watchEvents.episodeId })
        .from(watchEvents)
        .where(and(eq(watchEvents.mediaId, mediaId), isNotNull(watchEvents.episodeId)))
        .all();
      const watchedSet = new Set(existingEvs.map((e) => e.episodeId));

      sqlite.transaction(() => {
        for (const ep of seasonEps) {
          if (!watchedSet.has(ep.id)) {
            db.insert(watchEvents)
              .values({
                mediaId,
                episodeId: ep.id,
                watchedAt,
                source,
                sourceEventKey: sourceEventKey ? `${sourceEventKey}:s${ep.seasonNumber}e${ep.episodeNumber}` : null,
                createdAt: now,
              })
              .onConflictDoNothing()
              .run();
          }
        }
      })();
      recomputeWatchSummary(db, mediaId, true, true);
      return c.json(getMediaDetailPayload(db, mediaId));
    }

    // TV show: single episode toggle or mark
    if (body.seasonNumber !== undefined && body.episodeNumber !== undefined) {
      const ep = db
        .select()
        .from(episodes)
        .where(
          and(
            eq(episodes.mediaId, mediaId),
            eq(episodes.seasonNumber, body.seasonNumber),
            eq(episodes.episodeNumber, body.episodeNumber)
          )
        )
        .get();
      if (!ep) return c.json({ error: "Episode not found" }, 404);

      const existing = db
        .select()
        .from(watchEvents)
        .where(and(eq(watchEvents.mediaId, mediaId), eq(watchEvents.episodeId, ep.id)))
        .all();

      let added = false;
      if (body.toggle && existing.length > 0) {
        db.delete(watchEvents)
          .where(and(eq(watchEvents.mediaId, mediaId), eq(watchEvents.episodeId, ep.id)))
          .run();
      } else if (existing.length === 0 || sourceEventKey) {
        db.insert(watchEvents)
          .values({
            mediaId,
            episodeId: ep.id,
            watchedAt,
            source,
            sourceEventKey,
            createdAt: now,
          })
          .onConflictDoNothing()
          .run();
        added = true;
      }
      recomputeWatchSummary(db, mediaId, true, added);
      return c.json(getMediaDetailPayload(db, mediaId));
    }

    return c.json({ error: "Missing episodeNumber, seasonNumber+all, or next" }, 400);
  });

  app.delete("/api/v1/watch-events/:eventId", (c) => {
    const eventId = Number(c.req.param("eventId"));
    if (!Number.isInteger(eventId)) return c.json({ error: "Invalid eventId" }, 400);
    const ev = db.select().from(watchEvents).where(eq(watchEvents.id, eventId)).get();
    if (!ev) return c.json({ error: "Not found" }, 404);
    db.delete(watchEvents).where(eq(watchEvents.id, eventId)).run();
    recomputeWatchSummary(db, ev.mediaId, true);
    return c.json(getMediaDetailPayload(db, ev.mediaId));
  });

  // --- Notes (multi-entry per media + global diary feed) ---
  app.get("/api/v1/notes", (c) => {
    const rows = db
      .select({
        id: notes.id,
        mediaId: notes.mediaId,
        seasonNumber: notes.seasonNumber,
        episodeNumber: notes.episodeNumber,
        content: notes.content,
        createdAt: notes.createdAt,
        updatedAt: notes.updatedAt,
        title: media.title,
        mediaType: media.mediaType,
        posterPath: media.posterPath,
        releaseDate: media.releaseDate,
      })
      .from(notes)
      .innerJoin(media, eq(media.id, notes.mediaId))
      .orderBy(desc(notes.createdAt), desc(notes.id))
      .all();

    return c.json({ notes: rows });
  });

  app.post("/api/v1/library/:id/notes", async (c) => {
    const mediaId = Number(c.req.param("id"));
    if (!Number.isInteger(mediaId)) return c.json({ error: "Invalid id" }, 400);
    const body = (await c.req.json().catch(() => ({}))) as {
      content?: string;
      seasonNumber?: number | null;
      episodeNumber?: number | null;
    };
    const content = (body.content || "").trim();
    if (!content) return c.json({ error: "Note content is required" }, 400);

    const now = new Date().toISOString();
    const inserted = db
      .insert(notes)
      .values({
        mediaId,
        seasonNumber: body.seasonNumber ?? null,
        episodeNumber: body.episodeNumber ?? null,
        content,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();

    return c.json({ note: inserted, detail: getMediaDetailPayload(db, mediaId) }, 201);
  });

  app.patch("/api/v1/notes/:noteId", async (c) => {
    const noteId = Number(c.req.param("noteId"));
    if (!Number.isInteger(noteId)) return c.json({ error: "Invalid noteId" }, 400);
    const body = (await c.req.json().catch(() => ({}))) as { content?: string };
    const content = (body.content || "").trim();
    if (!content) return c.json({ error: "Note content is required" }, 400);

    const existing = db.select().from(notes).where(eq(notes.id, noteId)).get();
    if (!existing) return c.json({ error: "Not found" }, 404);

    db.update(notes)
      .set({ content, updatedAt: new Date().toISOString() })
      .where(eq(notes.id, noteId))
      .run();

    return c.json({ detail: getMediaDetailPayload(db, existing.mediaId) });
  });

  app.delete("/api/v1/notes/:noteId", (c) => {
    const noteId = Number(c.req.param("noteId"));
    if (!Number.isInteger(noteId)) return c.json({ error: "Invalid noteId" }, 400);
    const existing = db.select().from(notes).where(eq(notes.id, noteId)).get();
    if (!existing) return c.json({ error: "Not found" }, 404);
    db.delete(notes).where(eq(notes.id, noteId)).run();
    return c.json({ detail: getMediaDetailPayload(db, existing.mediaId) });
  });

  // --- Custom tags ---
  app.post("/api/v1/library/:id/tags", async (c) => {
    const mediaId = Number(c.req.param("id"));
    if (!Number.isInteger(mediaId)) return c.json({ error: "Invalid id" }, 400);
    const body = (await c.req.json().catch(() => ({}))) as { name?: string };
    const name = (body.name || "").trim();
    if (!name) return c.json({ error: "Tag name required" }, 400);

    let tagRow = db.select().from(tags).where(eq(tags.name, name)).get();
    if (!tagRow) {
      tagRow = db
        .insert(tags)
        .values({ name, createdAt: new Date().toISOString() })
        .returning()
        .get();
    }
    db.insert(mediaTags).values({ mediaId, tagId: tagRow.id }).onConflictDoNothing().run();
    return c.json(getMediaDetailPayload(db, mediaId));
  });

  app.delete("/api/v1/library/:id/tags/:tagName", (c) => {
    const mediaId = Number(c.req.param("id"));
    const tagName = decodeURIComponent(c.req.param("tagName"));
    const tagRow = db.select().from(tags).where(eq(tags.name, tagName)).get();
    if (tagRow) {
      db.delete(mediaTags)
        .where(and(eq(mediaTags.mediaId, mediaId), eq(mediaTags.tagId, tagRow.id)))
        .run();
    }
    return c.json(getMediaDetailPayload(db, mediaId));
  });

  // --- Batch idempotent sync import (for CLI / AI-driven external sync) ---
  app.post("/api/v1/sync/import", async (c) => {
    if (!tmdb) return c.json({ error: "TMDB_API_KEY not configured" }, 503);
    const body = (await c.req.json().catch(() => ({}))) as {
      provider?: WatchSource;
      dryRun?: boolean;
      items?: Array<{
        mediaType: MediaType;
        tmdbId: number;
        status?: LibraryStatus;
        liked?: boolean;
        externalId?: string;
        externalUrl?: string;
        watchedAt?: string | null;
        sourceEventKey?: string | null;
        episodes?: Array<{
          seasonNumber: number;
          episodeNumber: number;
          watchedAt?: string | null;
          sourceEventKey?: string | null;
        }>;
      }>;
    };

    const provider: WatchSource =
      body.provider && VALID_SOURCES.has(body.provider) ? body.provider : "manual";
    const items = Array.isArray(body.items) ? body.items : [];
    const dryRun = Boolean(body.dryRun);

    if (dryRun) {
      let existingCount = 0;
      let newCount = 0;
      for (const item of items) {
        const found = db
          .select({ id: media.id })
          .from(media)
          .where(and(eq(media.mediaType, item.mediaType), eq(media.tmdbId, item.tmdbId)))
          .get();
        if (found) existingCount++;
        else newCount++;
      }
      return c.json({ dryRun: true, provider, total: items.length, existingCount, newCount });
    }

    const now = new Date().toISOString();
    const run = db
      .insert(syncRuns)
      .values({ provider, startedAt: now, status: "running" })
      .returning()
      .get();

    let addedMedia = 0;
    let addedEvents = 0;
    const errors: Array<{ mediaType: string; tmdbId: number; error: string }> = [];

    try {
      for (const item of items) {
        if ((item.mediaType !== "movie" && item.mediaType !== "tv") || !Number.isInteger(item.tmdbId)) {
          errors.push({ mediaType: String(item.mediaType), tmdbId: Number(item.tmdbId), error: "Invalid mediaType or tmdbId" });
          continue;
        }
        try {
          const existedBefore = Boolean(
            db
              .select({ id: media.id })
              .from(media)
              .where(and(eq(media.mediaType, item.mediaType), eq(media.tmdbId, item.tmdbId)))
              .get()
          );

          const row = await ensureMediaFromTmdb(db, sqlite, tmdb, item.mediaType, item.tmdbId);
          if (!existedBefore) addedMedia++;

          const existingLib = db
            .select()
            .from(userLibrary)
            .where(eq(userLibrary.mediaId, row.id))
            .get();

          const defaultStatus: LibraryStatus =
            item.status && VALID_STATUSES.has(item.status)
              ? item.status
              : item.mediaType === "movie" && item.watchedAt !== undefined
                ? "watched"
                : item.episodes?.length
                  ? "watching"
                  : "watchlist";

          if (!existingLib) {
            db.insert(userLibrary)
              .values({
                mediaId: row.id,
                status: defaultStatus,
                liked: Boolean(item.liked),
                addedAt: item.watchedAt || now,
                updatedAt: now,
              })
              .run();
          } else {
            db.update(userLibrary)
              .set({
                status: item.status && VALID_STATUSES.has(item.status) ? item.status : existingLib.status,
                liked: item.liked !== undefined ? existingLib.liked || Boolean(item.liked) : existingLib.liked,
                updatedAt: now,
              })
              .where(eq(userLibrary.mediaId, row.id))
              .run();
          }

          if (provider !== "manual" && item.externalId) {
            db.insert(sourceLinks)
              .values({
                mediaId: row.id,
                provider,
                externalId: item.externalId,
                externalUrl: item.externalUrl ?? null,
                lastSyncedAt: now,
              })
              .onConflictDoNothing()
              .run();
          }

          if (item.mediaType === "movie" && (item.watchedAt !== undefined || item.sourceEventKey || item.status === "watched")) {
            const res = db
              .insert(watchEvents)
              .values({
                mediaId: row.id,
                episodeId: null,
                watchedAt: item.watchedAt ?? null,
                source: provider,
                sourceEventKey: item.sourceEventKey ?? null,
                createdAt: now,
              })
              .onConflictDoNothing()
              .run();
            if (res.changes > 0) addedEvents++;
          }

          if (item.mediaType === "tv" && item.episodes?.length) {
            for (const epItem of item.episodes) {
              const ep = db
                .select({ id: episodes.id })
                .from(episodes)
                .where(
                  and(
                    eq(episodes.mediaId, row.id),
                    eq(episodes.seasonNumber, epItem.seasonNumber),
                    eq(episodes.episodeNumber, epItem.episodeNumber)
                  )
                )
                .get();
              if (!ep) continue;

              const res = db
                .insert(watchEvents)
                .values({
                  mediaId: row.id,
                  episodeId: ep.id,
                  watchedAt: epItem.watchedAt ?? null,
                  source: provider,
                  sourceEventKey: epItem.sourceEventKey ?? null,
                  createdAt: now,
                })
                .onConflictDoNothing()
                .run();
              if (res.changes > 0) addedEvents++;
            }
          }

          recomputeWatchSummary(db, row.id, item.mediaType === "tv");
        } catch (err) {
          errors.push({
            mediaType: item.mediaType,
            tmdbId: item.tmdbId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      db.update(syncRuns)
        .set({
          finishedAt: new Date().toISOString(),
          addedCount: addedMedia,
          eventsCount: addedEvents,
          status: errors.length === items.length && items.length > 0 ? "failed" : "success",
          errorMessage: errors.length > 0 ? JSON.stringify(errors.slice(0, 10)) : null,
        })
        .where(eq(syncRuns.id, run.id))
        .run();

      return c.json({
        provider,
        total: items.length,
        addedMedia,
        addedEvents,
        errorCount: errors.length,
        errors,
      });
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
    }
  });

  app.get("/api/v1/sync/runs", (c) => {
    const runs = db.select().from(syncRuns).orderBy(desc(syncRuns.id)).limit(20).all();
    return c.json({ runs });
  });

  return app;
}
