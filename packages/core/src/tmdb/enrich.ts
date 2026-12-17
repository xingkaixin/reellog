import { and, eq } from "drizzle-orm";
import type Database from "better-sqlite3";
import type { ReelDb } from "../db/client.js";
import {
  episodes,
  genres,
  keywords,
  media,
  mediaCredits,
  mediaGenres,
  mediaKeywords,
  people,
  seasons,
  type CreditRoleType,
  type MediaType,
} from "../db/schema.js";
import type { TmdbClient, TmdbMovieDetail, TmdbSeasonDetail, TmdbTvDetail } from "./client.js";

function upsertGenresAndKeywords(
  db: ReelDb,
  mediaId: number,
  genreList: Array<{ id: number; name: string }>,
  keywordList: Array<{ id: number; name: string }>
) {
  db.delete(mediaGenres).where(eq(mediaGenres.mediaId, mediaId)).run();
  for (const g of genreList) {
    let row = db.select().from(genres).where(eq(genres.tmdbGenreId, g.id)).get();
    if (!row) {
      row = db.insert(genres).values({ tmdbGenreId: g.id, name: g.name }).returning().get();
    } else if (row.name !== g.name) {
      db.update(genres).set({ name: g.name }).where(eq(genres.id, row.id)).run();
    }
    db.insert(mediaGenres).values({ mediaId, genreId: row.id }).onConflictDoNothing().run();
  }

  db.delete(mediaKeywords).where(eq(mediaKeywords.mediaId, mediaId)).run();
  for (const kw of keywordList.slice(0, 20)) {
    let row = db.select().from(keywords).where(eq(keywords.tmdbKeywordId, kw.id)).get();
    if (!row) {
      row = db.insert(keywords).values({ tmdbKeywordId: kw.id, name: kw.name }).returning().get();
    }
    db.insert(mediaKeywords).values({ mediaId, keywordId: row.id }).onConflictDoNothing().run();
  }
}

function upsertCredits(
  db: ReelDb,
  mediaId: number,
  entries: Array<{
    tmdbPersonId: number;
    name: string;
    profilePath: string | null;
    roleType: CreditRoleType;
    characterName: string | null;
    displayOrder: number;
  }>
) {
  db.delete(mediaCredits).where(eq(mediaCredits.mediaId, mediaId)).run();
  for (const entry of entries) {
    let person = db.select().from(people).where(eq(people.tmdbPersonId, entry.tmdbPersonId)).get();
    if (!person) {
      person = db
        .insert(people)
        .values({
          tmdbPersonId: entry.tmdbPersonId,
          name: entry.name,
          profilePath: entry.profilePath,
        })
        .returning()
        .get();
    } else if (person.name !== entry.name || person.profilePath !== entry.profilePath) {
      db.update(people)
        .set({ name: entry.name, profilePath: entry.profilePath })
        .where(eq(people.id, person.id))
        .run();
    }

    db.insert(mediaCredits)
      .values({
        mediaId,
        personId: person.id,
        roleType: entry.roleType,
        characterName: entry.characterName,
        displayOrder: entry.displayOrder,
      })
      .run();
  }
}

function writeMovieDetail(db: ReelDb, sqlite: Database.Database, mediaId: number, detail: TmdbMovieDetail) {
  const now = new Date().toISOString();
  sqlite.transaction(() => {
    db.update(media)
      .set({
        imdbId: detail.imdb_id || detail.external_ids?.imdb_id || null,
        title: detail.title,
        originalTitle: detail.original_title || null,
        overview: detail.overview || null,
        releaseDate: detail.release_date || null,
        runtimeMinutes: detail.runtime ?? null,
        tmdbStatus: detail.status || null,
        voteAverage: detail.vote_average ?? null,
        voteCount: detail.vote_count ?? null,
        posterPath: detail.poster_path || null,
        backdropPath: detail.backdrop_path || null,
        metadataSyncedAt: now,
      })
      .where(eq(media.id, mediaId))
      .run();

    upsertGenresAndKeywords(db, mediaId, detail.genres || [], detail.keywords?.keywords || []);

    const directors = (detail.credits?.crew || [])
      .filter((c) => c.job === "Director")
      .map((c, idx) => ({
        tmdbPersonId: c.id,
        name: c.name,
        profilePath: c.profile_path || null,
        roleType: "director" as const,
        characterName: null,
        displayOrder: idx,
      }));

    const cast = (detail.credits?.cast || []).slice(0, 15).map((c, idx) => ({
      tmdbPersonId: c.id,
      name: c.name,
      profilePath: c.profile_path || null,
      roleType: "cast" as const,
      characterName: c.character || null,
      displayOrder: idx,
    }));

    upsertCredits(db, mediaId, [...directors, ...cast]);
  })();
}

function writeTvDetail(
  db: ReelDb,
  sqlite: Database.Database,
  mediaId: number,
  detail: TmdbTvDetail,
  seasonDetails: TmdbSeasonDetail[]
) {
  const now = new Date().toISOString();
  sqlite.transaction(() => {
    db.update(media)
      .set({
        imdbId: detail.external_ids?.imdb_id || null,
        title: detail.name,
        originalTitle: detail.original_name || null,
        overview: detail.overview || null,
        releaseDate: detail.first_air_date || null,
        runtimeMinutes: detail.episode_run_time?.[0] ?? null,
        tmdbStatus: detail.status || null,
        voteAverage: detail.vote_average ?? null,
        voteCount: detail.vote_count ?? null,
        posterPath: detail.poster_path || null,
        backdropPath: detail.backdrop_path || null,
        seasonCount: detail.number_of_seasons ?? null,
        episodeCount: detail.number_of_episodes ?? null,
        metadataSyncedAt: now,
      })
      .where(eq(media.id, mediaId))
      .run();

    upsertGenresAndKeywords(db, mediaId, detail.genres || [], detail.keywords?.results || []);

    const creators = (detail.created_by || []).map((c, idx) => ({
      tmdbPersonId: c.id,
      name: c.name,
      profilePath: c.profile_path || null,
      roleType: "creator" as const,
      characterName: null,
      displayOrder: idx,
    }));

    const cast = (detail.credits?.cast || []).slice(0, 15).map((c, idx) => ({
      tmdbPersonId: c.id,
      name: c.name,
      profilePath: c.profile_path || null,
      roleType: "cast" as const,
      characterName: c.character || null,
      displayOrder: idx,
    }));

    upsertCredits(db, mediaId, [...creators, ...cast]);

    for (const s of seasonDetails) {
      let seasonRow = db
        .select()
        .from(seasons)
        .where(and(eq(seasons.mediaId, mediaId), eq(seasons.seasonNumber, s.season_number)))
        .get();

      if (!seasonRow) {
        seasonRow = db
          .insert(seasons)
          .values({
            mediaId,
            tmdbSeasonId: s.id,
            seasonNumber: s.season_number,
            name: s.name || (s.season_number === 0 ? "特别篇" : `第 ${s.season_number} 季`),
            overview: s.overview || null,
            airDate: s.air_date || null,
            posterPath: s.poster_path || null,
            episodeCount: s.episodes?.length ?? 0,
          })
          .returning()
          .get();
      } else {
        db.update(seasons)
          .set({
            tmdbSeasonId: s.id,
            name: s.name || seasonRow.name,
            overview: s.overview || null,
            airDate: s.air_date || null,
            posterPath: s.poster_path || null,
            episodeCount: s.episodes?.length ?? seasonRow.episodeCount,
          })
          .where(eq(seasons.id, seasonRow.id))
          .run();
      }

      for (const ep of s.episodes || []) {
        const existingEp = db
          .select()
          .from(episodes)
          .where(
            and(
              eq(episodes.mediaId, mediaId),
              eq(episodes.seasonNumber, ep.season_number),
              eq(episodes.episodeNumber, ep.episode_number)
            )
          )
          .get();

        if (!existingEp) {
          db.insert(episodes)
            .values({
              mediaId,
              seasonId: seasonRow.id,
              tmdbEpisodeId: ep.id,
              seasonNumber: ep.season_number,
              episodeNumber: ep.episode_number,
              name: ep.name || `第 ${ep.episode_number} 集`,
              overview: ep.overview || null,
              airDate: ep.air_date || null,
              runtimeMinutes: ep.runtime ?? null,
              voteAverage: ep.vote_average ?? null,
              stillPath: ep.still_path || null,
            })
            .run();
        } else {
          db.update(episodes)
            .set({
              seasonId: seasonRow.id,
              tmdbEpisodeId: ep.id,
              name: ep.name || existingEp.name,
              overview: ep.overview || null,
              airDate: ep.air_date || null,
              runtimeMinutes: ep.runtime ?? null,
              voteAverage: ep.vote_average ?? null,
              stillPath: ep.still_path || null,
            })
            .where(eq(episodes.id, existingEp.id))
            .run();
        }
      }
    }
  })();
}

export async function enrichMediaRow(
  db: ReelDb,
  sqlite: Database.Database,
  tmdb: TmdbClient,
  mediaId: number
) {
  const row = db.select().from(media).where(eq(media.id, mediaId)).get();
  if (!row || !row.tmdbId) {
    throw new Error(`Media ${mediaId} not found or missing tmdbId`);
  }

  if (row.mediaType === "movie") {
    const detail = await tmdb.getMovieDetail(row.tmdbId);
    writeMovieDetail(db, sqlite, mediaId, detail);
    return { mediaId, mediaType: "movie" as const, seasonsFetched: 0 };
  }

  const detail = await tmdb.getTvDetail(row.tmdbId);
  const seasonSummaries = (detail.seasons || []).filter((s) => s.episode_count > 0);
  const seasonDetails: TmdbSeasonDetail[] = [];

  for (const summary of seasonSummaries) {
    try {
      const sd = await tmdb.getTvSeason(row.tmdbId, summary.season_number);
      seasonDetails.push(sd);
    } catch {
      // Skip unavailable special seasons rather than failing the whole show
    }
  }

  writeTvDetail(db, sqlite, mediaId, detail, seasonDetails);
  return { mediaId, mediaType: "tv" as const, seasonsFetched: seasonDetails.length };
}

export async function ensureMediaFromTmdb(
  db: ReelDb,
  sqlite: Database.Database,
  tmdb: TmdbClient,
  mediaType: MediaType,
  tmdbId: number
) {
  let row = db
    .select()
    .from(media)
    .where(and(eq(media.mediaType, mediaType), eq(media.tmdbId, tmdbId)))
    .get();

  if (!row) {
    row = db
      .insert(media)
      .values({
        mediaType,
        tmdbId,
        title: `${mediaType}:${tmdbId}`,
        metadataSyncedAt: null,
      })
      .returning()
      .get();
  }

  if (!row.metadataSyncedAt) {
    await enrichMediaRow(db, sqlite, tmdb, row.id);
    row = db.select().from(media).where(eq(media.id, row.id)).get()!;
  }

  return row;
}
