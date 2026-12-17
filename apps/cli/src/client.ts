import type { CliConfig } from "./config.js";

export type MediaRef =
  | { kind: "id"; id: number }
  | { kind: "tmdb"; mediaType: "movie" | "tv"; tmdbId: number };

export function parseRef(raw: string): MediaRef {
  if (/^\d+$/.test(raw)) {
    return { kind: "id", id: Number(raw) };
  }
  const match = raw.match(/^(movie|tv):(\d+)$/);
  if (match) {
    return {
      kind: "tmdb",
      mediaType: match[1] as "movie" | "tv",
      tmdbId: Number(match[2]),
    };
  }
  throw new Error(`Invalid media reference "${raw}". Expected numeric id (e.g. 539) or movie:<tmdbId> / tv:<tmdbId>.`);
}

export class ApiClient {
  constructor(private readonly cfg: CliConfig) {}

  async request<T>(method: string, pathname: string, body?: unknown): Promise<T> {
    const url = `${this.cfg.apiUrl}${pathname}`;
    const headers: Record<string, string> = {
      accept: "application/json",
    };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
    }
    if (this.cfg.token) {
      headers.authorization = `Bearer ${this.cfg.token}`;
    }

    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Cannot reach ReelLog server at ${this.cfg.apiUrl}: ${msg}`);
    }

    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { raw: text };
      }
    }

    if (!res.ok) {
      const errMsg =
        parsed && typeof parsed === "object" && "error" in parsed
          ? String((parsed as { error: unknown }).error)
          : res.statusText;
      const err = new Error(`HTTP ${res.status} on ${method} ${pathname}: ${errMsg}`);
      (err as Error & { status?: number }).status = res.status;
      throw err;
    }

    return parsed as T;
  }

  async resolveMediaId(
    rawRef: string,
    opts?: { autoEnsure?: boolean; defaultStatus?: string }
  ): Promise<number> {
    const ref = parseRef(rawRef);
    if (ref.kind === "id") return ref.id;

    try {
      const existing = await this.request<{ media: { id: number } }>(
        "GET",
        `/api/v1/library/tmdb/${ref.mediaType}/${ref.tmdbId}`
      );
      return existing.media.id;
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status !== 404 || !opts?.autoEnsure) {
        throw err;
      }
      const created = await this.request<{ media: { id: number } }>(
        "PUT",
        `/api/v1/library/tmdb/${ref.mediaType}/${ref.tmdbId}`,
        opts.defaultStatus ? { status: opts.defaultStatus } : {}
      );
      return created.media.id;
    }
  }
}
