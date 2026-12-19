import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

import { Bookmark, Check, ChevronRight, Heart, Play } from "lucide-react";
import {
  api,
  formatYear,
  tmdbImg,
  type LibraryListItem,
  type LibraryListResponse,
} from "../api";
import { homeRoute, type HomeStatusFilter, type MediaFilterType } from "../router";

type SortKey = "recent" | "tmdb_rating" | "release_date" | "added";

const MEDIA_TABS: Array<{ key: MediaFilterType; label: string }> = [
  { key: "all", label: "全部" },
  { key: "movie", label: "电影" },
  { key: "tv", label: "剧集" },
];

const SORT_STORAGE_KEY = "reellog.library.sort";
const VALID_SORTS = new Set<SortKey>(["recent", "tmdb_rating", "release_date", "added"]);

function readSavedSort(): SortKey {
  try {
    const saved = window.localStorage.getItem(SORT_STORAGE_KEY) as SortKey | null;
    if (saved && VALID_SORTS.has(saved)) return saved;
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return "recent";
}

const pad = (n: number) => String(n).padStart(2, "0");
const PAGE_SIZE = 36;
const MAX_CACHE_ENTRIES = 16;

interface HomeListSnapshot {
  items: LibraryListItem[];
  total: number;
  counts: LibraryListResponse["counts"] | null;
}

// In-memory snapshots let back-navigation render full paginated height synchronously
// so TanStack Router scroll restoration lands on the exact prior offset without jumping.
const homeListCache = new Map<string, HomeListSnapshot>();
let cachedSpotlight: { items: LibraryListItem[]; spotIdx: number } | null = null;

function makeCacheKey(
  type: MediaFilterType,
  status: HomeStatusFilter | undefined,
  liked: boolean,
  sort: SortKey,
  q: string
): string {
  return `${type}|${status ?? "all"}|${liked ? "1" : "0"}|${sort}|${q.trim()}`;
}

function writeListCache(key: string, snap: HomeListSnapshot) {
  if (homeListCache.has(key)) {
    homeListCache.delete(key);
  }
  homeListCache.set(key, snap);
  if (homeListCache.size > MAX_CACHE_ENTRIES) {
    const oldest = homeListCache.keys().next().value;
    if (oldest !== undefined) homeListCache.delete(oldest);
  }
}

export function HomeView() {
  const navigate = homeRoute.useNavigate();
  const search = homeRoute.useSearch();

  const mediaType: MediaFilterType = search.type ?? "all";
  const statusFilter: HomeStatusFilter | undefined =
    mediaType === "movie" && search.status === "watching" ? undefined : search.status;
  const likedOnly = Boolean(search.liked);
  const urlQuery = search.q ?? "";

  const [sort, setSort] = useState<SortKey>(() => readSavedSort());
  const [queryInput, setQueryInput] = useState(urlQuery);

  const initialKey = makeCacheKey(mediaType, statusFilter, likedOnly, sort, urlQuery);
  const initialSnap = homeListCache.get(initialKey);

  const [spotlightList, setSpotlightList] = useState<LibraryListItem[]>(
    () => cachedSpotlight?.items ?? []
  );
  const [spotIdx, setSpotIdx] = useState(() => cachedSpotlight?.spotIdx ?? 0);
  const [advancing, setAdvancing] = useState(false);

  const [items, setItems] = useState<LibraryListItem[]>(() => initialSnap?.items ?? []);
  const [total, setTotal] = useState(() => initialSnap?.total ?? 0);
  const [counts, setCounts] = useState<LibraryListResponse["counts"] | null>(
    () => initialSnap?.counts ?? null
  );
  const [loading, setLoading] = useState(() => !initialSnap);
  const [loadingMore, setLoadingMore] = useState(false);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const requestSeqRef = useRef(0);

  const cacheKey = makeCacheKey(mediaType, statusFilter, likedOnly, sort, urlQuery);

  useEffect(() => {
    setQueryInput(urlQuery);
  }, [urlQuery]);

  useEffect(() => {
    if (queryInput.trim() === urlQuery.trim()) return;
    const timer = window.setTimeout(() => {
      const trimmed = queryInput.trim();
      void navigate({
        to: "/",
        search: { ...search, q: trimmed || undefined },
        replace: true,
        resetScroll: false,
      });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [queryInput, urlQuery, search, navigate]);

  const loadSpotlight = useCallback(async () => {
    const watching = await api.listLibrary({ status: "watching", type: "tv", limit: 8 });
    const nextList =
      watching.items.length > 0
        ? watching.items
        : (await api.listLibrary({ liked: true, limit: 6 })).items;
    setSpotlightList(nextList);
    setSpotIdx((prev) => {
      const clamped = prev < nextList.length ? prev : 0;
      cachedSpotlight = { items: nextList, spotIdx: clamped };
      return clamped;
    });
  }, []);

  const loadList = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    const cached = homeListCache.get(cacheKey);
    if (cached) {
      setItems(cached.items);
      setTotal(cached.total);
      setCounts(cached.counts);
      setLoading(false);
    } else {
      setLoading(true);
    }

    const fetchLimit = Math.min(600, Math.max(PAGE_SIZE, cached?.items.length ?? PAGE_SIZE));
    try {
      const res = await api.listLibrary({
        status: statusFilter ?? "all",
        liked: likedOnly,
        type: mediaType,
        sort,
        q: urlQuery.trim() || undefined,
        limit: fetchLimit,
        offset: 0,
      });
      if (seq !== requestSeqRef.current) return;
      setItems(res.items);
      setTotal(res.total);
      setCounts(res.counts);
      writeListCache(cacheKey, { items: res.items, total: res.total, counts: res.counts });
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, [cacheKey, mediaType, statusFilter, likedOnly, sort, urlQuery]);

  const loadNextPage = useCallback(async () => {
    if (loading || loadingMore || items.length >= total) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);
    try {
      const res = await api.listLibrary({
        status: statusFilter ?? "all",
        liked: likedOnly,
        type: mediaType,
        sort,
        q: urlQuery.trim() || undefined,
        limit: PAGE_SIZE,
        offset: items.length,
      });
      if (seq !== requestSeqRef.current) return;
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        const extra = res.items.filter((x) => !seen.has(x.id));
        const merged = [...prev, ...extra];
        writeListCache(cacheKey, { items: merged, total: res.total, counts: res.counts });
        return merged;
      });
      setTotal(res.total);
      setCounts(res.counts);
    } finally {
      if (seq === requestSeqRef.current) setLoadingMore(false);
    }
  }, [loading, loadingMore, items.length, total, cacheKey, mediaType, statusFilter, likedOnly, sort, urlQuery]);

  useEffect(() => {
    void loadSpotlight();
  }, [loadSpotlight]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || items.length >= total) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadNextPage();
        }
      },
      { rootMargin: "420px 0px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [items.length, total, loadNextPage]);

  function openDetail(id: number) {
    void navigate({ to: "/media/$mediaId", params: { mediaId: String(id) } });
  }

  function handleMediaTabChange(nextType: MediaFilterType) {
    if (nextType === mediaType) return;
    void navigate({
      to: "/",
      search: {
        ...search,
        type: nextType === "all" ? undefined : nextType,
        status: nextType === "movie" && search.status === "watching" ? undefined : search.status,
      },
      resetScroll: false,
    });
  }

  function handleToggleStatusFilter(target: HomeStatusFilter) {
    void navigate({
      to: "/",
      search: {
        ...search,
        status: search.status === target ? undefined : target,
      },
      resetScroll: false,
    });
  }

  function handleToggleLikedFilter() {
    void navigate({
      to: "/",
      search: {
        ...search,
        liked: search.liked ? undefined : true,
      },
      resetScroll: false,
    });
  }

  function handleSortChange(nextSort: SortKey) {
    setSort(nextSort);
    try {
      window.localStorage.setItem(SORT_STORAGE_KEY, nextSort);
    } catch {
      // Ignore storage access errors
    }
  }

  function handlePickSpot(idx: number) {
    setSpotIdx(idx);
    if (cachedSpotlight) {
      cachedSpotlight = { ...cachedSpotlight, spotIdx: idx };
    }
  }

  const spot = spotlightList[spotIdx] ?? spotlightList[0] ?? null;

  async function handleAdvance(item: LibraryListItem) {
    if (advancing) return;
    setAdvancing(true);
    try {
      await api.watch(item.id, { next: true });
      await Promise.all([loadSpotlight(), loadList()]);
    } finally {
      setAdvancing(false);
    }
  }

  async function handleToggleLike(item: LibraryListItem) {
    const nextLiked = !item.liked;
    setSpotlightList((prev) => {
      const next = prev.map((x) => (x.id === item.id ? { ...x, liked: nextLiked } : x));
      cachedSpotlight = { items: next, spotIdx };
      return next;
    });
    const nextCounts = counts ? { ...counts, liked: counts.liked + (nextLiked ? 1 : -1) } : counts;
    setCounts(nextCounts);
    setItems((prev) => {
      const next = prev.map((x) => (x.id === item.id ? { ...x, liked: nextLiked } : x));
      writeListCache(cacheKey, { items: next, total, counts: nextCounts });
      return next;
    });
    await api.patchLibrary(item.id, { liked: nextLiked });
  }

  const spotBackdrop = spot ? tmdbImg(spot.backdropPath || spot.posterPath, "w1280") : null;
  const spotDone = spot?.progress?.watchedEpisodes ?? 0;
  const spotTotal = spot?.progress?.totalEpisodes ?? 0;
  const spotPct = spotTotal > 0 ? Math.min(100, Math.round((spotDone / spotTotal) * 100)) : 0;
  const spotSegs = Math.min(Math.max(spotTotal, 1), 24);
  const spotNext = spot?.progress?.nextEpisode ?? null;

  const statusChips: Array<{ key: HomeStatusFilter; label: string; count?: number }> = [
    ...(mediaType !== "movie"
      ? [{ key: "watching" as const, label: "在追", count: counts?.watching }]
      : []),
    { key: "watchlist", label: "想看", count: counts?.watchlist },
    { key: "watched", label: "已看", count: counts?.watched },
  ];

  return (
    <div>
      {spot && (
        <section className="stage feature">
          {spotBackdrop && (
            <div className="stage-bg" style={{ backgroundImage: `url(${spotBackdrop})` }} />
          )}
          <div className="stage-scrim" />

          <div className="lead">
            <div className="cue">
              <span className="cue-dash" />
              <span>{spot.status === "watching" ? "正在追剧" : "私人片单"}</span>
            </div>

            <button
              type="button"
              className="hero-title-btn"
              onClick={() => openDetail(spot.id)}
            >
              <h1 className="hero-title">{spot.title}</h1>
            </button>

            <div className="hero-line">
              {spotNext ? (
                <>
                  <b>
                    S{pad(spotNext.seasonNumber)} E{pad(spotNext.episodeNumber)}
                  </b>
                  <span className="hero-divider" />
                  <span>{spotNext.name}</span>
                </>
              ) : (
                <>
                  <span>{formatYear(spot.releaseDate)}</span>
                  {spot.genres.length > 0 && (
                    <>
                      <span className="hero-divider" />
                      <span>{spot.genres.slice(0, 3).join(" / ")}</span>
                    </>
                  )}
                </>
              )}
            </div>

            {spot.mediaType === "tv" && spotTotal > 0 && (
              <div className="meter">
                <span
                  className="meter-bar"
                  style={
                    {
                      "--pc": `${spotPct}%`,
                      "--segs": spotSegs,
                    } as CSSProperties
                  }
                />
                <span>
                  {spotDone} / {spotTotal} 集
                </span>
              </div>
            )}

            <div className="actions-row">
              {spot.mediaType === "tv" && spotNext ? (
                <button
                  type="button"
                  className="btn-primary"
                  disabled={advancing}
                  onClick={() => void handleAdvance(spot)}
                >
                  <Check size={17} />
                  <span>{advancing ? "记录中..." : "本集看完了"}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => openDetail(spot.id)}
                >
                  <span>查看详情</span>
                  <ChevronRight size={16} />
                </button>
              )}

              <button
                type="button"
                className={`btn-circle ${spot.liked ? "liked" : ""}`}
                onClick={() => void handleToggleLike(spot)}
                aria-label={spot.liked ? "取消喜欢" : "喜欢"}
                title={spot.liked ? "取消喜欢" : "喜欢"}
              >
                <Heart size={18} fill={spot.liked ? "currentColor" : "none"} />
              </button>

              <button type="button" className="btn-more" onClick={() => openDetail(spot.id)}>
                <span>详情</span>
                <ChevronRight size={15} />
              </button>
            </div>
          </div>

          {spotlightList.length > 1 && (
            <div className="reel" aria-label="切换在追剧集">
              {spotlightList.slice(0, 5).map((item, idx) => {
                const thumb = tmdbImg(item.backdropPath || item.posterPath, "w300");
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`reel-item ${idx === spotIdx ? "picked" : ""}`}
                    onClick={() => handlePickSpot(idx)}
                    title={item.title}
                  >
                    {thumb && <img src={thumb} alt={item.title} loading="lazy" />}
                    <span>{pad(idx + 1)}</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section className="shelf">
        <div className="filters-bar">
          {MEDIA_TABS.map((t) => {
            const count = counts?.[t.key];
            return (
              <button
                key={t.key}
                type="button"
                className={`tab-btn ${mediaType === t.key ? "active" : ""}`}
                onClick={() => handleMediaTabChange(t.key)}
              >
                <span>{t.label}</span>
                {count !== undefined && <span className="tab-count">{count}</span>}
              </button>
            );
          })}

          <div className="push" />

          <div className="filter-controls">
            <input
              type="search"
              className="local-filter-input"
              placeholder="筛选库内片名..."
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
            />
            <select
              className="compact-select"
              aria-label="排序方式"
              value={sort}
              onChange={(e) => handleSortChange(e.target.value as SortKey)}
            >
              <option value="recent">最近动态</option>
              <option value="tmdb_rating">TMDB 评分</option>
              <option value="release_date">上映年份</option>
              <option value="added">加入时间</option>
            </select>
          </div>
        </div>

        <div className="sub-filters-bar" aria-label="按状态与喜欢筛选">
          {statusChips.map((chip) => {
            const active = statusFilter === chip.key;
            return (
              <button
                key={chip.key}
                type="button"
                aria-pressed={active}
                data-filter={chip.key}
                className={`filter-chip ${active ? "active" : ""}`}
                onClick={() => handleToggleStatusFilter(chip.key)}
              >
                {chip.key === "watching" && <Play size={12} fill={active ? "currentColor" : "none"} />}
                {chip.key === "watchlist" && <Bookmark size={12} fill={active ? "currentColor" : "none"} />}
                {chip.key === "watched" && <Check size={13} />}
                <span>{chip.label}</span>
                {chip.count !== undefined && <span className="chip-count">{chip.count}</span>}
              </button>
            );
          })}

          <span className="sub-filter-divider" aria-hidden="true" />

          <button
            type="button"
            aria-pressed={likedOnly}
            data-filter="liked"
            className={`filter-chip ${likedOnly ? "active" : ""}`}
            onClick={handleToggleLikedFilter}
          >
            <Heart size={12} fill={likedOnly ? "currentColor" : "none"} />
            <span>喜欢</span>
            {counts?.liked !== undefined && <span className="chip-count">{counts.liked}</span>}
          </button>
        </div>

        {loading && items.length === 0 ? (
          <div className="empty-state">加载片库中...</div>
        ) : items.length === 0 ? (
          <div className="empty-state">没有符合条件的影片。</div>
        ) : (
          <>
            <div className="posters-grid">
              {items.map((item) => {
                const posterUrl = tmdbImg(item.posterPath, "w342");
                const prog = item.progress;
                const pct =
                  prog && prog.totalEpisodes > 0
                    ? Math.min(100, Math.round((prog.watchedEpisodes / prog.totalEpisodes) * 100))
                    : null;

                return (
                  <article key={item.id} className="poster-item">
                    <button
                      type="button"
                      className="poster-card-btn"
                      onClick={() => openDetail(item.id)}
                    >
                      <div className="poster-img-wrap">
                        {posterUrl ? (
                          <img src={posterUrl} alt={item.title} loading="lazy" />
                        ) : (
                          <div className="poster-fallback">{item.title}</div>
                        )}
                        {item.status === "watching" && pct !== null && (
                          <div className="poster-progress">
                            <span style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </div>
                      <strong className="poster-name">{item.title}</strong>
                      <div className="poster-sub">
                        {formatYear(item.releaseDate)} · {item.mediaType === "movie" ? "电影" : "剧集"}
                        {item.status === "watching" && prog && prog.totalEpisodes > 0
                          ? ` · ${prog.watchedEpisodes}/${prog.totalEpisodes}`
                          : item.voteAverage
                            ? ` · ${item.voteAverage.toFixed(1)}`
                            : ""}
                      </div>
                    </button>

                    <button
                      type="button"
                      className={`poster-heart ${item.liked ? "liked" : ""}`}
                      onClick={() => void handleToggleLike(item)}
                      aria-label={item.liked ? `取消喜欢 ${item.title}` : `喜欢 ${item.title}`}
                    >
                      <Heart size={16} fill={item.liked ? "currentColor" : "none"} />
                    </button>
                  </article>
                );
              })}
            </div>

            <div ref={sentinelRef} className="load-more-row">
              {loadingMore ? (
                <small>正在加载更多（{items.length} / {total}）...</small>
              ) : items.length >= total && total > PAGE_SIZE ? (
                <small>已显示全部 {total} 部</small>
              ) : null}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
