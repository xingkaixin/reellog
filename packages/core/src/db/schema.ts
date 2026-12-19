import {
  sqliteTable,
  integer,
  text,
  real,
  uniqueIndex,
  index,
  primaryKey,
} from "drizzle-orm/sqlite-core";

export type MediaType = "movie" | "tv";
export type LibraryStatus = "none" | "watchlist" | "watching" | "watched" | "dropped";
export type WatchSource = "manual" | "plex" | "justwatch" | "letterboxd";
export type CreditRoleType = "cast" | "director" | "creator";

// ---------------------------------------------------------------------------
// 1. Objective Metadata Layer (TMDB — safe to refresh anytime)
// ---------------------------------------------------------------------------

export const media = sqliteTable(
  "media",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    mediaType: text("media_type").$type<MediaType>().notNull(),
    tmdbId: integer("tmdb_id"),
    imdbId: text("imdb_id"),
    title: text("title").notNull(),
    originalTitle: text("original_title"),
    overview: text("overview"),
    releaseDate: text("release_date"),
    runtimeMinutes: integer("runtime_minutes"),
    tmdbStatus: text("tmdb_status"),
    voteAverage: real("vote_average"),
    voteCount: integer("vote_count"),
    posterPath: text("poster_path"),
    backdropPath: text("backdrop_path"),
    seasonCount: integer("season_count"),
    episodeCount: integer("episode_count"),
    // NULL means stub record imported from an external list and pending full TMDB enrichment
    metadataSyncedAt: text("metadata_synced_at"),
  },
  (t) => [
    uniqueIndex("media_type_tmdb_uidx").on(t.mediaType, t.tmdbId),
    index("media_imdb_idx").on(t.imdbId),
  ]
);

export const seasons = sqliteTable(
  "seasons",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    mediaId: integer("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    tmdbSeasonId: integer("tmdb_season_id"),
    seasonNumber: integer("season_number").notNull(),
    name: text("name").notNull(),
    overview: text("overview"),
    airDate: text("air_date"),
    posterPath: text("poster_path"),
    episodeCount: integer("episode_count").notNull().default(0),
  },
  (t) => [uniqueIndex("seasons_media_num_uidx").on(t.mediaId, t.seasonNumber)]
);

export const episodes = sqliteTable(
  "episodes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    mediaId: integer("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    seasonId: integer("season_id")
      .notNull()
      .references(() => seasons.id, { onDelete: "cascade" }),
    tmdbEpisodeId: integer("tmdb_episode_id"),
    seasonNumber: integer("season_number").notNull(),
    episodeNumber: integer("episode_number").notNull(),
    name: text("name").notNull(),
    overview: text("overview"),
    airDate: text("air_date"),
    runtimeMinutes: integer("runtime_minutes"),
    voteAverage: real("vote_average"),
    stillPath: text("still_path"),
  },
  (t) => [
    uniqueIndex("episodes_media_se_uidx").on(t.mediaId, t.seasonNumber, t.episodeNumber),
    index("episodes_season_idx").on(t.seasonId),
  ]
);

export const people = sqliteTable(
  "people",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    tmdbPersonId: integer("tmdb_person_id").notNull(),
    name: text("name").notNull(),
    profilePath: text("profile_path"),
  },
  (t) => [uniqueIndex("people_tmdb_uidx").on(t.tmdbPersonId)]
);

export const mediaCredits = sqliteTable(
  "media_credits",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    mediaId: integer("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    personId: integer("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    roleType: text("role_type").$type<CreditRoleType>().notNull(),
    characterName: text("character_name"),
    displayOrder: integer("display_order").notNull().default(0),
  },
  (t) => [index("media_credits_media_idx").on(t.mediaId)]
);

export const genres = sqliteTable(
  "genres",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    tmdbGenreId: integer("tmdb_genre_id").notNull(),
    name: text("name").notNull(),
  },
  (t) => [uniqueIndex("genres_tmdb_uidx").on(t.tmdbGenreId)]
);

export const mediaGenres = sqliteTable(
  "media_genres",
  {
    mediaId: integer("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    genreId: integer("genre_id")
      .notNull()
      .references(() => genres.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.mediaId, t.genreId] })]
);

export const keywords = sqliteTable(
  "keywords",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    tmdbKeywordId: integer("tmdb_keyword_id").notNull(),
    name: text("name").notNull(),
  },
  (t) => [uniqueIndex("keywords_tmdb_uidx").on(t.tmdbKeywordId)]
);

export const mediaKeywords = sqliteTable(
  "media_keywords",
  {
    mediaId: integer("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    keywordId: integer("keyword_id")
      .notNull()
      .references(() => keywords.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.mediaId, t.keywordId] })]
);

// ---------------------------------------------------------------------------
// 2. Personal Asset Layer (User state, watch timeline, multi-notes, tags)
// ---------------------------------------------------------------------------

export const userLibrary = sqliteTable(
  "user_library",
  {
    mediaId: integer("media_id")
      .primaryKey()
      .references(() => media.id, { onDelete: "cascade" }),
    status: text("status").$type<LibraryStatus>().notNull(),
    liked: integer("liked", { mode: "boolean" }).notNull().default(false),
    firstWatchedAt: text("first_watched_at"),
    lastWatchedAt: text("last_watched_at"),
    addedAt: text("added_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("user_library_status_idx").on(t.status),
    index("user_library_last_watched_idx").on(t.lastWatchedAt),
  ]
);

export const watchEvents = sqliteTable(
  "watch_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    mediaId: integer("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    episodeId: integer("episode_id").references(() => episodes.id, { onDelete: "cascade" }),
    watchedAt: text("watched_at"),
    source: text("source").$type<WatchSource>().notNull(),
    sourceEventKey: text("source_event_key"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("watch_events_source_key_uidx").on(t.sourceEventKey),
    index("watch_events_media_idx").on(t.mediaId),
    index("watch_events_episode_idx").on(t.episodeId),
  ]
);

export const notes = sqliteTable(
  "notes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    mediaId: integer("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    seasonNumber: integer("season_number"),
    episodeNumber: integer("episode_number"),
    content: text("content").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [index("notes_media_idx").on(t.mediaId)]
);

export const tags = sqliteTable(
  "tags",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    name: text("name").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("tags_name_uidx").on(t.name)]
);

export const mediaTags = sqliteTable(
  "media_tags",
  {
    mediaId: integer("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    tagId: integer("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.mediaId, t.tagId] })]
);

// ---------------------------------------------------------------------------
// 3. External Source Mapping & Sync Audit Layer
// ---------------------------------------------------------------------------

export const sourceLinks = sqliteTable(
  "source_links",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    mediaId: integer("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    provider: text("provider").$type<Exclude<WatchSource, "manual">>().notNull(),
    externalId: text("external_id").notNull(),
    externalUrl: text("external_url"),
    lastSyncedAt: text("last_synced_at").notNull(),
  },
  (t) => [
    uniqueIndex("source_links_provider_ext_uidx").on(t.provider, t.externalId),
    index("source_links_media_idx").on(t.mediaId),
  ]
);

export const syncRuns = sqliteTable("sync_runs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  provider: text("provider").notNull(),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"),
  addedCount: integer("added_count").notNull().default(0),
  eventsCount: integer("events_count").notNull().default(0),
  status: text("status").$type<"running" | "success" | "failed">().notNull(),
  errorMessage: text("error_message"),
});
