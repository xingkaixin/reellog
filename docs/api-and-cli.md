# HTTP API 与 CLI 设计

Web UI 与 CLI 共用同一套 `/api/v1` 接口。通过单一的 Access Token 鉴权，使 CLI 在本地与未来线上部署之间无缝切换。

---

## 1. 鉴权机制

- 服务端通过环境变量 `REEL_API_TOKEN` 配置单个个人密钥（本地开发若未设置且仅监听 `127.0.0.1` 可允许免鉴权，监听非回环地址或部署线上时强制要求配置）。
- 请求头统一使用：`Authorization: Bearer <REEL_API_TOKEN>`。
- Web UI 在同源本地访问时可自动使用会话 Cookie（登录一次输入口令即可），无需每次粘贴 Token；CLI 统一使用 Bearer Token。

---

## 2. 核心 REST API

### 搜索与 TMDB 预览（不落库）

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/v1/tmdb/search?q=<keyword>&type=all\|movie\|tv` | 实时搜索 TMDB，并在每条结果上附带本地收录状态（`inLibrary`, `status`, `liked`） |
| `GET /api/v1/tmdb/:mediaType/:tmdbId` | 预览未收录作品的 TMDB 详情（含演职员与分季概览），不写库 |

### 个人资料库管理

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/v1/library` | 分页/筛选查询个人资料库。支持 `status`、`type`、`liked`、`tag`、`genre`、`q`、`sort`（`recent_watched` / `added` / `release_date` / `tmdb_rating`） |
| `GET /api/v1/library/:id` | 获取单部作品完整信息：元数据、演职员、个人状态、喜欢、标签、多条短评、观看事件，以及剧集的各季与单集观看状态 |
| `PUT /api/v1/library/tmdb/:mediaType/:tmdbId` | **核心幂等入库接口**：若本地不存在则自动从 TMDB 抓取完整元数据建档；同时设置 `status` / `liked` / `tags` |
| `PATCH /api/v1/library/:id` | 更新 `status`、`liked` 或 `tags` |
| `DELETE /api/v1/library/:id` | 从个人资料库移除（级联清理个人记录） |
| `POST /api/v1/library/:id/refresh` | 重新拉取 TMDB 元数据（更新评分、补齐连载剧集的新季与新集） |

### 观看打卡与剧集进度

| 方法与路径 | 说明 |
| --- | --- |
| `POST /api/v1/library/:id/watch` | 记录一次观看事件：电影传 `{ watchedAt?, source? }`；剧集可传 `{ seasonNumber, episodeNumber }` 或 `{ seasonNumber, all: true }` 整季打卡 |
| `DELETE /api/v1/watch-events/:eventId` | 撤销某条观看记录（自动重算 `first_watched_at`、`last_watched_at` 与剧集进度） |

### 多条短评

| 方法与路径 | 说明 |
| --- | --- |
| `POST /api/v1/library/:id/notes` | 新增一条短评 `{ content, seasonNumber?, episodeNumber? }` |
| `PATCH /api/v1/notes/:noteId` | 编辑短评 |
| `DELETE /api/v1/notes/:noteId` | 删除短评 |

### 外部同步与批量导入

| 方法与路径 | 说明 |
| --- | --- |
| `POST /api/v1/sync/import` | 供 CLI 批量提交外部平台观看记录（支持通过 `tmdbId`、`imdbId` 或片名+年份自动匹配建档、按 `source_event_key` 幂等写入 `watch_events` 并更新状态） |
| `GET /api/v1/sync/runs` | 查看最近同步历史与统计 |

---

## 3. CLI (`reellog`) 设计

CLI 配置文件位于 `~/.config/reellog/config.json`（或由环境变量 `REEL_API_URL` / `REEL_API_TOKEN` 覆盖）：

```json
{
  "apiUrl": "http://127.0.0.1:4310",
  "token": "rl_xxxxxxxxxxxxxxxx"
}
```

### 常用命令

```bash
# 1. 连接配置（切本地或 CF 只需改 apiUrl 与 token）
reellog config set api-url http://127.0.0.1:4310
reellog config set token <your-token>

# 2. 搜索与快速操作
reellog search "暗黑"
reellog add tv:70523 --status watchlist
reellog watch movie:496243 --at 2026-12-17 --like
reellog watch tv:70523 --season 1 --episode 3
reellog note movie:496243 "结构非常工整，值得二刷"

# 3. 自动化同步（读取本地 Plex 播放记录并推送到 ReelLog API）
reellog sync plex                  # 增量同步最近观看记录
reellog sync plex --full           # 全量核对历史记录
reellog sync plex --dry-run        # 仅预览变更，不写入
```

### 定时自动化闭环

以每周日定时任务为例：

1. `reellog sync plex` 从本地 Plex 读取观看历史（含电影与剧集单集时间戳、IMDb/TMDB GUID）。
2. 调用 `POST /api/v1/sync/import` 批量提交到 ReelLog 服务端。
3. 服务端对尚未收录的作品自动向 TMDB 拉取完整元数据建档，无需用户提前加愿望清单；对已存在事件按 `source_event_key` 跳过。
4. 同步完成后，网页端打开即可看到最新的已看清单、追剧进度条与首次观看时间。
