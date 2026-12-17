# ReelLog

A personal movie and TV show tracking hub powered by local SQLite and TMDB metadata, with a unified HTTP API for both its Web UI (PWA) and CLI.

## Features

- **SQLite single source of truth**: Movies, TV shows, seasons, episodes, cast/crew, genres, keywords, personal status (`watchlist` / `watching` / `watched` / `dropped`), likes, custom tags, unlimited multi-entry notes, and full watch event timelines (first watch & rewatches).
- **On-demand TMDB enrichment**: Live TMDB search & preview without polluting the local library; automatically fetches full metadata, posters, backdrops, credits, and per-episode stills once saved.
- **Unified Web + CLI API**: Hono REST API with `HttpOnly` cookie login for the browser and Bearer token auth for the `reellog` CLI and batch idempotent imports.
- **Self-hostable & portable**: Built with TypeScript, Node 26, pnpm workspaces, Drizzle ORM (SQLite), Hono, and React + Vite (PWA).

## Quick Start

```bash
cp .env.example .env
# Fill TMDB_API_KEY (and optional REEL_API_TOKEN) in .env

pnpm install
pnpm db:migrate
pnpm build
pnpm start
```

For local development with hot reload:

```bash
pnpm dev:server
pnpm dev:web
```

## Documentation

- [Design Overview](./docs/README.md)
- [Architecture](./docs/architecture.md)
- [Data Model](./docs/data-model.md)
- [HTTP API & CLI](./docs/api-and-cli.md)
