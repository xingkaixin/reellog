export type MediaType = "movie" | "tv";
export type LibraryStatus = "none" | "watchlist" | "watching" | "watched" | "dropped";

export const STATUS_LABELS: Record<LibraryStatus, string> = {
  none: "未标记",
  watchlist: "想看",
  watching: "在追",
  watched: "已看",
  dropped: "已停追",
};

export function tmdbImg(path: string | null | undefined, size: "w185" | "w300" | "w342" | "w500" | "w780" | "w1280" = "w342") {
  if (!path) return null;
  return `https://image.tmdb.org/t/p/${size}${path}`;
}

export function formatYear(date: string | null | undefined) {
  return date ? date.slice(0, 4) : "";
}

export function formatDateShort(iso: string | null | undefined) {
  if (!iso) return "";
  return iso.slice(0, 10);
}

export interface NextEpisode {
  id: number;
  seasonNumber: number;
  episodeNumber: number;
  name: string;
  overview: string | null;
  stillPath: string | null;
  runtimeMinutes: number | null;
}

export interface TvProgress {
  watchedEpisodes: number;
  totalEpisodes: number;
  nextEpisode: NextEpisode | null;
}

export interface LibraryListItem {
  id: number;
  mediaType: MediaType;
  tmdbId: number | null;
  title: string;
  originalTitle: string | null;
  overview: string | null;
  releaseDate: string | null;
  voteAverage: number | null;
  posterPath: string | null;
  backdropPath: string | null;
  seasonCount: number | null;
  episodeCount: number | null;
  status: LibraryStatus;
  liked: boolean;
  firstWatchedAt: string | null;
  lastWatchedAt: string | null;
  addedAt: string;
  updatedAt: string;
  genres: string[];
  progress: TvProgress | null;
}

export interface LibraryListResponse {
  total: number;
  counts: {
    all: number;
    movie: number;
    tv: number;
    watching: number;
    watchlist: number;
    watched: number;
    dropped: number;
    liked: number;
  };
  tags: Array<{ id: number; name: string }>;
  items: LibraryListItem[];
}

export interface MediaDetailResponse {
  media: {
    id: number;
    mediaType: MediaType;
    tmdbId: number | null;
    imdbId: string | null;
    title: string;
    originalTitle: string | null;
    overview: string | null;
    releaseDate: string | null;
    runtimeMinutes: number | null;
    tmdbStatus: string | null;
    voteAverage: number | null;
    voteCount: number | null;
    posterPath: string | null;
    backdropPath: string | null;
    seasonCount: number | null;
    episodeCount: number | null;
    metadataSyncedAt: string | null;
  };
  library: {
    mediaId: number;
    status: LibraryStatus;
    liked: boolean;
    firstWatchedAt: string | null;
    lastWatchedAt: string | null;
    addedAt: string;
    updatedAt: string;
  } | null;
  genres: Array<{ id: number; name: string }>;
  keywords: Array<{ id: number; name: string }>;
  credits: Array<{
    id: number;
    name: string;
    profilePath: string | null;
    roleType: "cast" | "director" | "creator";
    characterName: string | null;
    displayOrder: number;
  }>;
  tags: Array<{ id: number; name: string }>;
  notes: Array<{
    id: number;
    mediaId: number;
    seasonNumber: number | null;
    episodeNumber: number | null;
    content: string;
    createdAt: string;
    updatedAt: string;
  }>;
  watchEvents: Array<{
    id: number;
    mediaId: number;
    episodeId: number | null;
    watchedAt: string | null;
    source: string;
    createdAt: string;
  }>;
  seasons: Array<{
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
  }>;
  progress: TvProgress | null;
}

export interface TmdbSearchResult {
  tmdbId: number;
  mediaType: MediaType;
  title: string;
  originalTitle: string;
  overview: string;
  releaseDate: string;
  posterPath: string | null;
  backdropPath: string | null;
  voteAverage: number | null;
  inLibrary: boolean;
  localId: number | null;
  status: LibraryStatus | null;
  liked: boolean;
}

export interface TmdbPreviewDetail extends TmdbSearchResult {
  runtimeMinutes?: number | null;
  seasonCount?: number | null;
  episodeCount?: number | null;
  genres: string[];
  directors: string[];
  cast: string[];
}

export interface DiaryNote {
  id: number;
  mediaId: number;
  seasonNumber: number | null;
  episodeNumber: number | null;
  content: string;
  createdAt: string;
  updatedAt: string;
  title: string;
  mediaType: MediaType;
  posterPath: string | null;
  releaseDate: string | null;
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "same-origin",
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export const api = {
  authStatus: () => req<{ authRequired: boolean; authenticated: boolean }>("/api/v1/auth/status"),

  login: (token: string) =>
    req<{ ok: boolean }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ token }),
    }),

  logout: () => req<{ ok: boolean }>("/api/v1/auth/logout", { method: "POST" }),

  health: () => req<{ ok: boolean; mediaCount: number; syncedCount: number }>("/api/v1/health"),

  listLibrary: (params: Record<string, string | number | boolean | undefined>) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== "" && v !== false) sp.set(k, String(v));
    }
    return req<LibraryListResponse>(`/api/v1/library?${sp.toString()}`);
  },

  getDetail: (id: number) => req<MediaDetailResponse>(`/api/v1/library/${id}`),

  upsertFromTmdb: (
    mediaType: MediaType,
    tmdbId: number,
    body: { status?: LibraryStatus | null; liked?: boolean; note?: string }
  ) =>
    req<MediaDetailResponse>(`/api/v1/library/tmdb/${mediaType}/${tmdbId}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  patchLibrary: (id: number, body: { status?: LibraryStatus | null; liked?: boolean }) =>
    req<MediaDetailResponse>(`/api/v1/library/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  refreshTmdb: (id: number) =>
    req<MediaDetailResponse>(`/api/v1/library/${id}/refresh`, { method: "POST" }),

  watch: (
    id: number,
    body: {
      watchedAt?: string;
      seasonNumber?: number;
      episodeNumber?: number;
      all?: boolean;
      next?: boolean;
      toggle?: boolean;
    }
  ) =>
    req<MediaDetailResponse>(`/api/v1/library/${id}/watch`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  deleteWatchEvent: (eventId: number) =>
    req<MediaDetailResponse>(`/api/v1/watch-events/${eventId}`, { method: "DELETE" }),

  listNotes: () => req<{ notes: DiaryNote[] }>("/api/v1/notes"),

  addNote: (
    id: number,
    body: { content: string; seasonNumber?: number | null; episodeNumber?: number | null }
  ) =>
    req<{ detail: MediaDetailResponse }>(`/api/v1/library/${id}/notes`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  deleteNote: (noteId: number) =>
    req<{ detail: MediaDetailResponse }>(`/api/v1/notes/${noteId}`, { method: "DELETE" }),

  addTag: (id: number, name: string) =>
    req<MediaDetailResponse>(`/api/v1/library/${id}/tags`, {
      method: "POST",
      body: JSON.stringify({ name }),
    }),

  removeTag: (id: number, name: string) =>
    req<MediaDetailResponse>(`/api/v1/library/${id}/tags/${encodeURIComponent(name)}`, {
      method: "DELETE",
    }),

  searchTmdb: (q: string, type: "all" | "movie" | "tv" = "all") =>
    req<{ results: TmdbSearchResult[]; totalResults: number }>(
      `/api/v1/tmdb/search?q=${encodeURIComponent(q)}&type=${type}`
    ),

  previewTmdb: (mediaType: MediaType, tmdbId: number) =>
    req<TmdbPreviewDetail>(`/api/v1/tmdb/${mediaType}/${tmdbId}`),
};
