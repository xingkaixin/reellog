#!/usr/bin/env node
import fs from "node:fs";
import { parseArgs } from "node:util";
import { ApiClient, parseRef } from "./client.js";
import {
  configFilePath,
  loadStoredConfig,
  maskToken,
  resolveConfig,
  saveStoredConfig,
} from "./config.js";

const HELP = `ReelLog CLI — 操作本地或远端 ReelLog 个人影视库

Usage:
  reellog <command> [args] [options]

Commands:
  config show                          查看当前 API 地址与 Token 状态
  config set <api-url|token> <value>   写入配置（~/.config/reellog/config.json）
  config clear token                   清除已保存的 Token

  status                               检查服务端连接与片库统计
  search <query>                       实时搜索 TMDB 并显示本地收录状态
  list                                 筛选查看本地片库
  show <ref>                           查看单部作品详情（ref 为本地 ID 或 movie:<tmdbId> / tv:<tmdbId>）
  add <movie:id|tv:id>                 从 TMDB 建档并加入资料库
  watch <ref>                          记录观看（电影/重看、单集、整季、下一集；未入库时自动向 TMDB 建档）
  like <ref> [--off]                   标记或取消喜欢
  note <ref> <content>                 新增一条短评（支持 --season / --episode）
  tag <ref> <name> [--remove]          添加或移除自定义标签
  refresh <ref>                        从 TMDB 重新拉取元数据与分集
  import <file.json|->                 批量幂等导入外部观看记录（支持 stdin）

Global Options:
  --api-url <url>                      临时覆盖 API 地址（或设 REEL_API_URL）
  --token <token>                      临时覆盖 Bearer Token（或设 REEL_API_TOKEN）
  --json                               以纯 JSON 输出，适合脚本与 AI 调用
  -h, --help                           显示帮助

Examples:
  reellog search "星际穿越"
  reellog add tv:70523 --status watchlist
  reellog watch movie:157336 --at 2026-12-17 --source plex --event-key plex:12345
  reellog watch tv:93166 --season 2 --episode 1 --source plex
  reellog watch tv:93166 --next
  reellog note tv:93166 "第二季开场节奏很快" --season 2 --episode 1
  reellog import plex-history.json --provider plex --json
`;

function printJson(data: unknown) {
  console.log(JSON.stringify(data, null, 2));
}

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on("data", (c) => chunks.push(Buffer.from(c)));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", reject);
  });
}

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    strict: false,
    options: {
      help: { type: "boolean", short: "h" },
      json: { type: "boolean" },
      "api-url": { type: "string" },
      token: { type: "string" },
      type: { type: "string" },
      status: { type: "string" },
      liked: { type: "boolean" },
      like: { type: "boolean" },
      off: { type: "boolean" },
      tag: { type: "string" },
      q: { type: "string" },
      sort: { type: "string" },
      limit: { type: "string" },
      offset: { type: "string" },
      note: { type: "string" },
      at: { type: "string" },
      season: { type: "string" },
      episode: { type: "string" },
      all: { type: "boolean" },
      next: { type: "boolean" },
      toggle: { type: "boolean" },
      source: { type: "string" },
      "event-key": { type: "string" },
      remove: { type: "boolean" },
      provider: { type: "string" },
      "dry-run": { type: "boolean" },
    },
  });

  const cmd = positionals[0];
  const asJson = Boolean(values.json);

  if (values.help || !cmd || cmd === "help") {
    console.log(HELP);
    return;
  }

  // --- config command (local only, no network required) ---
  if (cmd === "config") {
    const sub = positionals[1] || "show";
    if (sub === "show") {
      const cfg = resolveConfig({
        apiUrl: typeof values["api-url"] === "string" ? values["api-url"] : undefined,
        token: typeof values.token === "string" ? values.token : undefined,
      });
      const out = {
        configFile: configFilePath(),
        apiUrl: cfg.apiUrl,
        token: maskToken(cfg.token),
      };
      if (asJson) return printJson(out);
      console.log(`Config file: ${out.configFile}`);
      console.log(`API URL:     ${out.apiUrl}`);
      console.log(`Token:       ${out.token}`);
      return;
    }

    if (sub === "set") {
      const key = positionals[2];
      const val = positionals[3];
      if (!key || !val) {
        throw new Error("Usage: reellog config set <api-url|token> <value>");
      }
      const stored = loadStoredConfig();
      if (key === "api-url" || key === "apiUrl") {
        stored.apiUrl = val.replace(/\/+$/, "");
      } else if (key === "token") {
        stored.token = val;
      } else {
        throw new Error(`Unknown config key "${key}". Use "api-url" or "token".`);
      }
      saveStoredConfig(stored);
      if (asJson) return printJson({ ok: true, key });
      console.log(`Saved ${key} to ${configFilePath()}`);
      return;
    }

    if (sub === "clear" && positionals[2] === "token") {
      const stored = loadStoredConfig();
      delete stored.token;
      saveStoredConfig(stored);
      if (asJson) return printJson({ ok: true });
      console.log("Cleared stored token.");
      return;
    }

    throw new Error("Usage: reellog config <show|set|clear>");
  }

  const cfg = resolveConfig({
    apiUrl: typeof values["api-url"] === "string" ? values["api-url"] : undefined,
    token: typeof values.token === "string" ? values.token : undefined,
  });
  const client = new ApiClient(cfg);

  // --- status ---
  if (cmd === "status") {
    const data = await client.request<Record<string, unknown>>("GET", "/api/v1/health");
    if (asJson) return printJson(data);
    console.log(`Server:   ${cfg.apiUrl} (OK)`);
    console.log(`Library:  ${data.libraryCount} titles (${data.syncedCount} TMDB synced)`);
    console.log(`TMDB API: ${data.tmdbConfigured ? "configured" : "missing"}`);
    return;
  }

  // --- search ---
  if (cmd === "search") {
    const query = positionals.slice(1).join(" ").trim();
    if (!query) throw new Error("Usage: reellog search <query> [--type all|movie|tv]");
    const type = typeof values.type === "string" ? values.type : "all";
    const data = await client.request<{
      totalResults: number;
      results: Array<{
        tmdbId: number;
        mediaType: string;
        title: string;
        releaseDate: string;
        voteAverage: number | null;
        inLibrary: boolean;
        localId: number | null;
        status: string | null;
      }>;
    }>("GET", `/api/v1/tmdb/search?q=${encodeURIComponent(query)}&type=${encodeURIComponent(type)}`);
    if (asJson) return printJson(data);
    if (data.results.length === 0) {
      console.log("No results.");
      return;
    }
    for (const r of data.results.slice(0, 15)) {
      const ref = `${r.mediaType}:${r.tmdbId}`;
      const year = r.releaseDate ? r.releaseDate.slice(0, 4) : "----";
      const score = r.voteAverage ? r.voteAverage.toFixed(1) : "-";
      const state = r.inLibrary ? `[#${r.localId} ${r.status}]` : "[not in library]";
      console.log(`${ref.padEnd(14)} ${year}  ${score.padStart(4)}  ${r.title}  ${state}`);
    }
    return;
  }

  // --- list ---
  if (cmd === "list") {
    const sp = new URLSearchParams();
    if (typeof values.status === "string") sp.set("status", values.status);
    if (typeof values.type === "string") sp.set("type", values.type);
    if (values.liked) sp.set("liked", "1");
    if (typeof values.tag === "string") sp.set("tag", values.tag);
    if (typeof values.q === "string") sp.set("q", values.q);
    if (typeof values.sort === "string") sp.set("sort", values.sort);
    sp.set("limit", typeof values.limit === "string" ? values.limit : "30");
    if (typeof values.offset === "string") sp.set("offset", values.offset);

    const data = await client.request<{
      total: number;
      counts: Record<string, number>;
      items: Array<{
        id: number;
        mediaType: string;
        tmdbId: number | null;
        title: string;
        releaseDate: string | null;
        status: string;
        liked: boolean;
        progress: { watchedEpisodes: number; totalEpisodes: number } | null;
      }>;
    }>("GET", `/api/v1/library?${sp.toString()}`);

    if (asJson) return printJson(data);
    console.log(`Showing ${data.items.length} of ${data.total} titles:`);
    for (const item of data.items) {
      const ref = item.tmdbId ? `${item.mediaType}:${item.tmdbId}` : `#${item.id}`;
      const year = item.releaseDate ? item.releaseDate.slice(0, 4) : "----";
      const prog =
        item.progress && item.progress.totalEpisodes > 0
          ? ` ${item.progress.watchedEpisodes}/${item.progress.totalEpisodes}`
          : "";
      const heart = item.liked ? " ♥" : "";
      console.log(
        `#${String(item.id).padEnd(4)} ${ref.padEnd(14)} ${year}  ${item.status.padEnd(9)} ${item.title}${prog}${heart}`
      );
    }
    return;
  }

  // --- show ---
  if (cmd === "show") {
    const rawRef = positionals[1];
    if (!rawRef) throw new Error("Usage: reellog show <id | movie:tmdbId | tv:tmdbId>");
    const id = await client.resolveMediaId(rawRef);
    const detail = await client.request<{
      media: {
        id: number;
        mediaType: string;
        tmdbId: number | null;
        title: string;
        releaseDate: string | null;
        voteAverage: number | null;
        overview: string | null;
      };
      library: { status: string; liked: boolean; firstWatchedAt: string | null } | null;
      tags: Array<{ name: string }>;
      notes: Array<{ createdAt: string; content: string }>;
      progress: { watchedEpisodes: number; totalEpisodes: number; nextEpisode: { seasonNumber: number; episodeNumber: number; name: string } | null } | null;
      watchEvents: Array<{ watchedAt: string | null; source: string }>;
    }>("GET", `/api/v1/library/${id}`);

    if (asJson) return printJson(detail);
    const m = detail.media;
    console.log(`#${m.id} ${m.title} (${m.mediaType}:${m.tmdbId}, ${m.releaseDate || "N/A"})`);
    console.log(
      `Status: ${detail.library?.status || "none"}  Liked: ${detail.library?.liked ? "yes" : "no"}  TMDB: ${m.voteAverage?.toFixed(1) ?? "-"}`
    );
    if (detail.progress) {
      const next = detail.progress.nextEpisode;
      console.log(
        `Progress: ${detail.progress.watchedEpisodes}/${detail.progress.totalEpisodes}` +
          (next ? `  Next: S${String(next.seasonNumber).padStart(2, "0")}E${String(next.episodeNumber).padStart(2, "0")} ${next.name}` : "")
      );
    }
    if (detail.tags.length > 0) {
      console.log(`Tags: ${detail.tags.map((t) => `#${t.name}`).join(" ")}`);
    }
    if (detail.notes.length > 0) {
      console.log(`Notes (${detail.notes.length}):`);
      for (const n of detail.notes.slice(0, 5)) {
        console.log(`  - [${n.createdAt.slice(0, 10)}] ${n.content}`);
      }
    }
    return;
  }

  // --- add ---
  if (cmd === "add") {
    const rawRef = positionals[1];
    if (!rawRef) throw new Error("Usage: reellog add <movie:tmdbId|tv:tmdbId> [--status ...] [--like] [--note ...]");
    const ref = parseRef(rawRef);
    if (ref.kind !== "tmdb") {
      throw new Error("add requires a TMDB ref: movie:<tmdbId> or tv:<tmdbId>");
    }
    const payload: Record<string, unknown> = {};
    if (typeof values.status === "string") payload.status = values.status;
    if (values.like || values.liked) payload.liked = true;
    if (typeof values.note === "string") payload.note = values.note;

    const detail = await client.request<{ media: { id: number; title: string }; library: { status: string } }>(
      "PUT",
      `/api/v1/library/tmdb/${ref.mediaType}/${ref.tmdbId}`,
      payload
    );
    if (asJson) return printJson(detail);
    console.log(`Saved #${detail.media.id} ${detail.media.title} (${detail.library.status})`);
    return;
  }

  // --- watch ---
  if (cmd === "watch") {
    const rawRef = positionals[1];
    if (!rawRef) throw new Error("Usage: reellog watch <ref> [--at ...] [--season N --episode M | --season N --all | --next]");
    const ref = parseRef(rawRef);
    const id = await client.resolveMediaId(rawRef, {
      autoEnsure: true,
      defaultStatus: ref.kind === "tmdb" && ref.mediaType === "tv" ? "watching" : "watched",
    });

    const payload: Record<string, unknown> = {};
    if (typeof values.at === "string") payload.watchedAt = values.at;
    if (typeof values.source === "string") payload.source = values.source;
    if (typeof values["event-key"] === "string") payload.sourceEventKey = values["event-key"];
    if (typeof values.season === "string") payload.seasonNumber = Number(values.season);
    if (typeof values.episode === "string") payload.episodeNumber = Number(values.episode);
    if (values.all) payload.all = true;
    if (values.next) payload.next = true;
    if (values.toggle) payload.toggle = true;

    let detail = await client.request<{
      media: { id: number; title: string };
      library: { status: string };
      progress: { watchedEpisodes: number; totalEpisodes: number } | null;
    }>("POST", `/api/v1/library/${id}/watch`, payload);

    if (values.like || values.liked) {
      detail = await client.request("PATCH", `/api/v1/library/${id}`, { liked: true });
    }

    if (asJson) return printJson(detail);
    const prog = detail.progress
      ? ` (${detail.progress.watchedEpisodes}/${detail.progress.totalEpisodes})`
      : "";
    console.log(`Logged watch for #${detail.media.id} ${detail.media.title} → ${detail.library.status}${prog}`);
    return;
  }

  // --- like ---
  if (cmd === "like") {
    const rawRef = positionals[1];
    if (!rawRef) throw new Error("Usage: reellog like <ref> [--off]");
    const id = await client.resolveMediaId(rawRef, { autoEnsure: true, defaultStatus: "watchlist" });
    const liked = !values.off;
    const detail = await client.request<{ media: { id: number; title: string }; library: { liked: boolean } }>(
      "PATCH",
      `/api/v1/library/${id}`,
      { liked }
    );
    if (asJson) return printJson(detail);
    console.log(`#${detail.media.id} ${detail.media.title}: liked=${detail.library.liked}`);
    return;
  }

  // --- note ---
  if (cmd === "note") {
    const rawRef = positionals[1];
    const content = positionals.slice(2).join(" ").trim();
    if (!rawRef || !content) throw new Error("Usage: reellog note <ref> <content> [--season N] [--episode M]");
    const id = await client.resolveMediaId(rawRef, { autoEnsure: true, defaultStatus: "watchlist" });
    const payload: Record<string, unknown> = { content };
    if (typeof values.season === "string") payload.seasonNumber = Number(values.season);
    if (typeof values.episode === "string") payload.episodeNumber = Number(values.episode);

    const res = await client.request<{ note: { id: number }; detail: { media: { id: number; title: string } } }>(
      "POST",
      `/api/v1/library/${id}/notes`,
      payload
    );
    if (asJson) return printJson(res);
    console.log(`Added note #${res.note.id} to #${res.detail.media.id} ${res.detail.media.title}`);
    return;
  }

  // --- tag ---
  if (cmd === "tag") {
    const rawRef = positionals[1];
    const tagName = positionals[2];
    if (!rawRef || !tagName) throw new Error("Usage: reellog tag <ref> <tagName> [--remove]");
    const id = await client.resolveMediaId(rawRef, { autoEnsure: true, defaultStatus: "watchlist" });
    const detail = values.remove
      ? await client.request<{ media: { title: string }; tags: Array<{ name: string }> }>(
          "DELETE",
          `/api/v1/library/${id}/tags/${encodeURIComponent(tagName)}`
        )
      : await client.request<{ media: { title: string }; tags: Array<{ name: string }> }>(
          "POST",
          `/api/v1/library/${id}/tags`,
          { name: tagName }
        );
    if (asJson) return printJson(detail);
    console.log(`${detail.media.title}: ${detail.tags.map((t) => `#${t.name}`).join(" ") || "(no tags)"}`);
    return;
  }

  // --- refresh ---
  if (cmd === "refresh") {
    const rawRef = positionals[1];
    if (!rawRef) throw new Error("Usage: reellog refresh <ref>");
    const id = await client.resolveMediaId(rawRef);
    const detail = await client.request<{ media: { id: number; title: string; metadataSyncedAt: string } }>(
      "POST",
      `/api/v1/library/${id}/refresh`
    );
    if (asJson) return printJson(detail);
    console.log(`Refreshed #${detail.media.id} ${detail.media.title} (${detail.media.metadataSyncedAt})`);
    return;
  }

  // --- import ---
  if (cmd === "import") {
    const sourceFile = positionals[1];
    if (!sourceFile) throw new Error("Usage: reellog import <file.json | -> [--provider plex|justwatch|letterboxd|manual] [--dry-run]");
    const rawText = sourceFile === "-" ? await readStdin() : fs.readFileSync(sourceFile, "utf8");
    const parsed = JSON.parse(rawText) as unknown;
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && "items" in parsed && Array.isArray((parsed as { items: unknown }).items)
        ? (parsed as { items: unknown[] }).items
        : null;
    if (!items) {
      throw new Error('Import JSON must be an array of items or { "items": [...] }');
    }

    const provider =
      typeof values.provider === "string"
        ? values.provider
        : parsed && typeof parsed === "object" && "provider" in parsed
          ? String((parsed as { provider: unknown }).provider)
          : "manual";

    const res = await client.request<Record<string, unknown>>("POST", "/api/v1/sync/import", {
      provider,
      dryRun: Boolean(values["dry-run"]),
      items,
    });
    if (asJson) return printJson(res);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  throw new Error(`Unknown command "${cmd}". Run "reellog --help" for usage.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
