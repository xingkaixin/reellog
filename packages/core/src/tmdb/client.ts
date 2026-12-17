const TMDB_BASE = "https://api.themoviedb.org/3";

export interface TmdbSearchItem {
  id: number;
  media_type: "movie" | "tv" | "person";
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  overview?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  vote_average?: number;
  vote_count?: number;
  genre_ids?: number[];
}

export interface TmdbGenre {
  id: number;
  name: string;
}

export interface TmdbKeyword {
  id: number;
  name: string;
}

export interface TmdbCastMember {
  id: number;
  name: string;
  character?: string;
  profile_path?: string | null;
  order?: number;
}

export interface TmdbCrewMember {
  id: number;
  name: string;
  job?: string;
  department?: string;
  profile_path?: string | null;
}

export interface TmdbSeasonSummary {
  id: number;
  season_number: number;
  name: string;
  overview?: string;
  air_date?: string | null;
  poster_path?: string | null;
  episode_count: number;
}

export interface TmdbEpisodeDetail {
  id: number;
  season_number: number;
  episode_number: number;
  name: string;
  overview?: string;
  air_date?: string | null;
  runtime?: number | null;
  vote_average?: number;
  still_path?: string | null;
}

export interface TmdbSeasonDetail {
  id: number;
  season_number: number;
  name: string;
  overview?: string;
  air_date?: string | null;
  poster_path?: string | null;
  episodes: TmdbEpisodeDetail[];
}

export interface TmdbMovieDetail {
  id: number;
  imdb_id?: string | null;
  title: string;
  original_title?: string;
  overview?: string;
  release_date?: string;
  runtime?: number | null;
  status?: string;
  vote_average?: number;
  vote_count?: number;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: TmdbGenre[];
  keywords?: { keywords?: TmdbKeyword[] };
  credits?: { cast?: TmdbCastMember[]; crew?: TmdbCrewMember[] };
  external_ids?: { imdb_id?: string | null };
}

export interface TmdbTvDetail {
  id: number;
  name: string;
  original_name?: string;
  overview?: string;
  first_air_date?: string;
  episode_run_time?: number[];
  status?: string;
  vote_average?: number;
  vote_count?: number;
  poster_path?: string | null;
  backdrop_path?: string | null;
  number_of_seasons?: number;
  number_of_episodes?: number;
  genres?: TmdbGenre[];
  keywords?: { results?: TmdbKeyword[] };
  created_by?: Array<{ id: number; name: string; profile_path?: string | null }>;
  credits?: { cast?: TmdbCastMember[]; crew?: TmdbCrewMember[] };
  external_ids?: { imdb_id?: string | null };
  seasons?: TmdbSeasonSummary[];
}

export class TmdbClient {
  private readonly apiKey: string;
  private readonly isBearer: boolean;

  constructor(apiKey: string) {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      throw new Error("TMDB_API_KEY is required");
    }
    this.apiKey = trimmed;
    this.isBearer = trimmed.includes(".");
  }

  private async request<T>(pathname: string, params: Record<string, string | number | boolean> = {}): Promise<T> {
    const url = new URL(`${TMDB_BASE}${pathname}`);
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, String(v));
    }

    const headers: Record<string, string> = {
      accept: "application/json",
    };
    if (this.isBearer) {
      headers.authorization = `Bearer ${this.apiKey}`;
    } else {
      url.searchParams.set("api_key", this.apiKey);
    }

    let lastError: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await fetch(url, {
          headers,
          signal: AbortSignal.timeout(15000),
        });
        if (res.status === 429) {
          const retryAfter = Number(res.headers.get("retry-after") || "1");
          await new Promise((r) => setTimeout(r, Math.max(retryAfter, 1) * 1000));
          continue;
        }
        if (res.status >= 500 && attempt < 3) {
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
          continue;
        }
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          const err = new Error(`TMDB ${res.status} on ${pathname}: ${text.slice(0, 200)}`);
          (err as Error & { status?: number }).status = res.status;
          throw err;
        }
        return (await res.json()) as T;
      } catch (err) {
        lastError = err;
        const status = (err as { status?: number })?.status;
        if (status && status < 500 && status !== 429) {
          throw err;
        }
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        }
      }
    }
    throw lastError;
  }

  async searchMulti(query: string, type: "all" | "movie" | "tv" = "all", page = 1) {
    const endpoint = type === "movie" ? "/search/movie" : type === "tv" ? "/search/tv" : "/search/multi";
    const data = await this.request<{ results: TmdbSearchItem[]; total_results: number }>(endpoint, {
      query,
      language: "zh-CN",
      include_adult: false,
      page,
    });
    const results = data.results
      .map((item) => ({
        ...item,
        media_type: type === "all" ? item.media_type : type,
      }))
      .filter((item): item is TmdbSearchItem & { media_type: "movie" | "tv" } =>
        item.media_type === "movie" || item.media_type === "tv"
      );
    return { results, totalResults: data.total_results };
  }

  async getMovieDetail(tmdbId: number): Promise<TmdbMovieDetail> {
    const zh = await this.request<TmdbMovieDetail>(`/movie/${tmdbId}`, {
      language: "zh-CN",
      append_to_response: "credits,keywords,external_ids",
    });
    if (!zh.overview) {
      const en = await this.request<TmdbMovieDetail>(`/movie/${tmdbId}`, { language: "en-US" }).catch(() => null);
      if (en?.overview) zh.overview = en.overview;
    }
    return zh;
  }

  async getTvDetail(tmdbId: number): Promise<TmdbTvDetail> {
    const zh = await this.request<TmdbTvDetail>(`/tv/${tmdbId}`, {
      language: "zh-CN",
      append_to_response: "credits,keywords,external_ids",
    });
    if (!zh.overview) {
      const en = await this.request<TmdbTvDetail>(`/tv/${tmdbId}`, { language: "en-US" }).catch(() => null);
      if (en?.overview) zh.overview = en.overview;
    }
    return zh;
  }

  async getTvSeason(tmdbId: number, seasonNumber: number): Promise<TmdbSeasonDetail> {
    return this.request<TmdbSeasonDetail>(`/tv/${tmdbId}/season/${seasonNumber}`, {
      language: "zh-CN",
    });
  }
}
