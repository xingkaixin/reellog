# 数据模型设计

数据库采用 SQLite（WAL 模式，开启 `PRAGMA foreign_keys = ON`）。表结构按职责分为三层：**客观元数据层**、**个人资产层**与**外部源映射层**。

---

## 1. ER 关系概览

```text
[客观元数据层 (TMDB)]                  [个人资产层 (User)]
media (movie / tv) ─────────────────┬── 1:1 ── user_library (status, liked)
  ├── 1:N ── seasons                ├── 1:N ── watch_events (movie / episode 观看流)
  │            └── 1:N ── episodes ─┤
  ├── 1:N ── media_credits ── people├── 1:N ── notes (多条短评，可挂单季/单集)
  ├── N:M ── genres                 └── N:M ── tags (自定义自由标签)
  └── N:M ── keywords
                                       [外部源映射层]
media ── 1:N ── source_links (plex / justwatch / letterboxd)
```

---

## 2. 客观元数据层（来自 TMDB，可随时重刷）

### `media`（电影与剧集主表）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | INTEGER PK | 本地自增主键 |
| `media_type` | TEXT NOT NULL | `'movie'` 或 `'tv'` |
| `tmdb_id` | INTEGER NOT NULL | TMDB ID，与 `media_type` 组成联合唯一索引 |
| `imdb_id` | TEXT | IMDb ID（如 `tt0903747`），便于与 Plex/Letterboxd 匹配 |
| `title` | TEXT NOT NULL | 展示标题（优先 `zh-CN`） |
| `original_title` | TEXT | 原语言标题 |
| `overview` | TEXT | 简介 |
| `release_date` | TEXT | 电影上映日 / 剧集首播日（`YYYY-MM-DD`） |
| `runtime_minutes` | INTEGER | 电影片长或剧集典型单集时长 |
| `tmdb_status` | TEXT | TMDB 状态（`Released`, `Returning Series`, `Ended` 等） |
| `vote_average` | REAL | TMDB 平均分 |
| `vote_count` | INTEGER | TMDB 评分人数 |
| `poster_path` | TEXT | 竖版海报相对路径 |
| `backdrop_path` | TEXT | 横版背景图相对路径 |
| `season_count` | INTEGER | 剧集总季数（电影为 NULL） |
| `episode_count` | INTEGER | 剧集总集数（电影为 NULL） |
| `metadata_synced_at` | TEXT NOT NULL | 最近一次从 TMDB 刷新时间（ISO 8601 UTC） |

### `seasons`（剧集分季表）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | INTEGER PK | 主键 |
| `media_id` | INTEGER FK | 关联 `media.id`（级联删除） |
| `tmdb_season_id` | INTEGER | TMDB 季 ID |
| `season_number` | INTEGER NOT NULL | 季号（`0` 为特别篇，`1..N` 为正片季）；与 `media_id` 唯一 |
| `name` | TEXT NOT NULL | 季名 |
| `overview` | TEXT | 分季简介 |
| `air_date` | TEXT | 首播日期 |
| `poster_path` | TEXT | 分季独立海报 |
| `episode_count` | INTEGER NOT NULL | 该季总集数 |

### `episodes`（剧集分集表）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | INTEGER PK | 主键 |
| `media_id` | INTEGER FK | 关联 `media.id` |
| `season_id` | INTEGER FK | 关联 `seasons.id` |
| `tmdb_episode_id` | INTEGER | TMDB 集 ID |
| `season_number` | INTEGER NOT NULL | 季号 |
| `episode_number` | INTEGER NOT NULL | 集号；`(media_id, season_number, episode_number)` 唯一 |
| `name` | TEXT NOT NULL | 单集名称 |
| `overview` | TEXT | 单集简介 |
| `air_date` | TEXT | 首播日期 |
| `runtime_minutes` | INTEGER | 单集时长 |
| `vote_average` | REAL | 单集 TMDB 评分 |
| `still_path` | TEXT | 单集横版剧照路径 |

### `people` & `media_credits`（演职人员）

- `people`: `id`, `tmdb_person_id` (UNIQUE), `name`, `profile_path`
- `media_credits`: `id`, `media_id`, `person_id`, `role_type` (`'cast' | 'director' | 'creator'`), `character_name`, `display_order`
- 入库时默认保留前 15 位主要演员 + 全部导演/主创，避免冗余数据膨胀。

### `genres` / `media_genres` 与 `keywords` / `media_keywords`

- 存放 TMDB 官方类型（剧情、科幻、悬疑等）与关键词，用于资料库按题材筛选。

---

## 3. 个人资产层（核心记录）

### `user_library`（个人资料库状态）

每部收录的影视在此表恰好有一条记录：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `media_id` | INTEGER PK FK | 关联 `media.id` |
| `status` | TEXT NOT NULL | `'watchlist'` \| `'watching'` \| `'watched'` \| `'dropped'` |
| `liked` | INTEGER NOT NULL DEFAULT 0 | 是否喜欢（`0` / `1`），替代强制评分 |
| `first_watched_at` | TEXT | 首次看完时间（由 `watch_events` 推导或手工指定） |
| `last_watched_at` | TEXT | 最近一次观看时间（用于按最近看过排序） |
| `added_at` | TEXT NOT NULL | 加入资料库时间 |
| `updated_at` | TEXT NOT NULL | 最近更新时间 |

### `watch_events`（观看事件流）

每次看完一部电影或某一集，均记录一条独立事件。这样既能支持**重看**，也能完整保留时间与来源证据：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | INTEGER PK | 主键 |
| `media_id` | INTEGER FK | 关联 `media.id` |
| `episode_id` | INTEGER FK | 电影为 NULL；剧集单集打卡关联 `episodes.id` |
| `watched_at` | TEXT | 观看时间（ISO 8601 UTC；若历史导入缺失具体日期允许为 NULL） |
| `source` | TEXT NOT NULL | `'manual'` \| `'plex'` \| `'justwatch'` \| `'letterboxd'` |
| `source_event_key` | TEXT | 外部平台幂等键（如 Plex history key），防止重复同步写入同一条记录 |
| `created_at` | TEXT NOT NULL | 入库时间 |

- **幂等去重**：`source_event_key` 非空时建立唯一索引；历史导入无时间戳的来源（如 JustWatch 已看标记）按 `(media_id, episode_id, source)` 去重。
- **首次观看日期规则**：同部作品存在多条事件时，`first_watched_at` 取最早的非空 `watched_at`，后续记录自然体现为重看。

### `notes`（多条短评）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | INTEGER PK | 主键 |
| `media_id` | INTEGER FK | 关联 `media.id` |
| `season_number` | INTEGER | 可选：针对某一季写的感想 |
| `episode_number` | INTEGER | 可选：针对某一集写的感想 |
| `content` | TEXT NOT NULL | 短评正文（纯文本 / 轻量 Markdown） |
| `created_at` | TEXT NOT NULL | 写入时间 |
| `updated_at` | TEXT NOT NULL | 修改时间 |

- 同一部作品不限制短评条数，界面按 `created_at` 倒序展示为一条个人观影笔记时间线。

### `tags` & `media_tags`（自定义标签）

- `tags`: `id`, `name` (UNIQUE), `created_at`
- `media_tags`: `(media_id, tag_id)` 联合主键
- 专门用于自由归类（如「年度十佳」「二刷候选」「家庭观影」），与 `status` 完全正交。

---

## 4. 外部源映射层

### `source_links`（外部平台 ID 绑定）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | INTEGER PK | 主键 |
| `media_id` | INTEGER FK | 关联 `media.id` |
| `provider` | TEXT NOT NULL | `'plex'` \| `'justwatch'` \| `'letterboxd'` |
| `external_id` | TEXT NOT NULL | 对应平台唯一标识（如 Plex ratingKey、Letterboxd slug） |
| `external_url` | TEXT | 外部详情页链接（可选） |
| `last_synced_at` | TEXT | 最近同步时间 |

联合唯一索引 `(provider, external_id)`，保证增量同步精准匹配、不误标同名作品。

### `sync_runs`（同步日志）

记录每次 CLI 自动同步的 `provider`、`started_at`、`finished_at`、`added_count`、`events_count`、`status` 与错误信息，方便在网页端查看最近同步状态。

---

## 5. 电视剧状态自动推导规则

对于剧集（`media_type = 'tv'`），排除 `season_number = 0`（特别篇）后统计已播正片集数：

1. **有部分正片集存在 `watch_events`**：若当前状态为 `watchlist` 或新入库，自动设为 `watching`。
2. **全部已播正片集均存在 `watch_events`**：若当前不是 `dropped`，自动设为 `watched`。
3. **手动覆盖优先**：用户主动标记为 `dropped`（弃坑）或手动整剧标为 `watched` 时，保留用户意图；整剧标 `watched` 时可一键为缺失正片集补齐 `manual` 观看事件。
