# 系统架构与技术栈

## 1. 架构总览

ReelLog 采用单服务统一写库架构：本地只运行一个轻量的 Node HTTP 服务，网页端与 CLI 均通过同一套 REST API 读写数据库并触发 TMDB 拉取。

```text
┌────────────────────┐      HTTP + Bearer Token      ┌──────────────────────────────┐
│  Web UI (Desktop / │ ────────────────────────────▶ │       apps/server (Hono)     │
│  Mobile PWA)       │                               │  - 静态前端资源托管          │
└────────────────────┘                               │  - REST API & Token 鉴权     │
                                                     │  - TMDB 代理与元数据补全     │
┌────────────────────┐      HTTP + Bearer Token      │                              │
│  apps/cli (reellog)│ ────────────────────────────▶ │       packages/core          │
│  - 手动命令行操作   │                               │  - Drizzle ORM (SQLite)      │
│  - Plex 定时同步    │                               │  - 领域读写与状态推导        │
└────────────────────┘                               └──────────────┬───────────────┘
                                                                    │
                                           ┌────────────────────────┴────────────────────────┐
                                           ▼                                                 ▼
                               ┌───────────────────────┐                         ┌───────────────────────┐
                               │   本地 SQLite (WAL)   │                         │      TMDB API v3      │
                               │   data/reellog.db     │                         │  元数据 & 官方图片CDN │
                               └───────────────────────┘                         └───────────────────────┘
```

### 为什么 CLI 不直接读写 SQLite 文件

1. **一套代码覆盖本地与线上**：本地连 `http://127.0.0.1:4310`，未来若迁到 Cloudflare，CLI 只改 `REEL_API_URL` 与 `REEL_API_TOKEN`，零逻辑重写。
2. **消除锁竞争与逻辑分叉**：所有 TMDB 建档、分集拉取和电视剧状态推导全部收口在服务端，避免网页与 CLI 各自维护一套写库逻辑。

---

## 2. 技术栈选择

| 层级 | 选型 | 理由 |
| --- | --- | --- |
| 语言与包管理 | TypeScript + Node.js + pnpm workspace | 全栈统一类型，开发与构建链路一致 |
| 数据库 | SQLite（开启 WAL 模式） | 单文件易备份、并发读写稳、体量完全适配个人影视库；后续也可被 DuckDB 直接挂载分析 |
| ORM / 迁移 | Drizzle ORM (`drizzle-orm/better-sqlite3`) | 轻量强类型 SQLite 方言；若迁移至 CF D1，仅替换驱动适配层 |
| API 框架 | Hono | 遵循 Web Fetch 标准，在 Node.js 与 Cloudflare Workers 上路由代码完全一致 |
| 前端 | React + Vite + TypeScript + PWA Manifest | 启动快、打包为静态文件直接由服务端托管，手机端可添加到主屏幕作为类原生 App 使用 |
| CLI | Node CLI（轻量参数解析 + `fetch`） | 仅依赖标准 HTTP 请求，打包体积小，可直接供定时任务调用 |

---

## 3. Monorepo 目录规划

```text
reellog/
├── docs/                  # 设计文档
├── packages/
│   └── core/              # Drizzle Schema、迁移脚本、TMDB 客户端、核心 Service
├── apps/
│   ├── server/            # Hono HTTP 服务、Bearer Token 中间件、前端静态托管
│   ├── web/               # React + Vite 前端应用（含 PWA）
│   └── cli/               # reellog 命令行工具与数据源导入器（如 Plex）
├── data/                  # 运行期数据目录（.gitignore 忽略）
│   └── reellog.db         # 本地 SQLite 数据库文件
├── pnpm-workspace.yaml
└── package.json
```

---

## 4. TMDB 集成与图片策略

### 搜索与详情（不落库）
- 用户在网页输入关键词时，服务端代理调用 TMDB `/search/multi`（过滤 `movie` 与 `tv`），按 `zh-CN` 返回结果，同时关联查询本地数据库，给已收录作品标出当前状态（如「在看」「已看」「愿望清单」）。
- 点开未收录作品的详情页时，服务端实时拉取 TMDB 详情（含演职员、季列表）返回展示，**不写入数据库**。

### 入库与元数据补全（按需落库）
- 当用户执行任意个人动作（设为想看/在看/已看/弃坑、点喜欢、写短评、打卡单集）或 CLI 推送一条观看记录时：
  1. 检查本地是否存在 `(media_type, tmdb_id)`。
  2. 若不存在，调用 TMDB 详情接口（`append_to_response=credits,keywords,external_ids`）；若为剧集，再逐季拉取各集明细，写入客观元数据层。
  3. 写入个人状态或观看事件。
- 标题、简介等文本优先取 `zh-CN`，空缺字段自动回退 `en-US` 或原语言。
- 详情页提供「刷新 TMDB 元数据」按钮（以及 CLI 刷新命令），针对连载中剧集补齐新季/新集与最新评分。

### 图片策略
- 数据库只保存 TMDB 相对路径（如 `poster_path`, `backdrop_path`, `still_path`, `profile_path`）。
- 前端按尺寸拼接 TMDB CDN 地址（海报列表 `w342`、详情海报 `w500`、背景图 `w1280`、单集剧照 `w300`），暂不做本地图片持久化，保持单文件数据库轻量。

---

## 5. 本地运行与未来云端迁移

### 阶段一：纯本地运行（默认）
- 本地通过 `pnpm dev` 开发，日常使用编译后单进程常驻运行（可配 macOS `launchd` 开机自启，监听 `127.0.0.1:4310` 或 Tailscale 网卡）。
- 手机外出访问可直接走 Tailscale 内网域名，添加到主屏幕即得 PWA 体验。
- 数据备份只需定期复制 `data/reellog.db`（或用 `sqlite3 .backup`）。

### 阶段二：按需迁移 Cloudflare（暂不实施）
- 仅当「Mac 关机时也必须在手机端随时读写」成为硬需求时触发。
- 迁移改动集中在两处：
  1. `packages/core` 的 Drizzle 实例由 `better-sqlite3` 切换为 `drizzle-orm/d1`。
  2. `apps/server` 入口由 `@hono/node-server` 切换为 Cloudflare Workers `export default app`，静态资源走 Workers Assets。
- 业务路由、前端代码、CLI 与 SQLite 表结构无需重写。
