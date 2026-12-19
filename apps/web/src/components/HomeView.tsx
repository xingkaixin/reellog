import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Check, ChevronRight, Heart } from "lucide-react";
import {
  api,
  formatYear,
  tmdbImg,
  type LibraryListItem,
  type LibraryListResponse,
} from "../api";

interface HomeViewProps {
  onOpenDetail: (id: number) => void;
}

type TabKey = "all" | "watching" | "watchlist" | "watched" | "dropped" | "liked";
type SortKey = "recent" | "tmdb_rating" | "release_date" | "added";

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "all", label: "全部" },
  { key: "watching", label: "在追" },
  { key: "watchlist", label: "想看" },
  { key: "watched", label: "已看" },
  { key: "dropped", label: "弃坑" },
  { key: "liked", label: "喜欢" },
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

export function HomeView({ onOpenDetail }: HomeViewProps) {
  const [spotlightList, setSpotlightList] = useState<LibraryListItem[]>([]);
  const [spotIdx, setSpotIdx] = useState(0);
  const [advancing, setAdvancing] = useState(false);

  const [tab, setTab] = useState<TabKey>("all");
  const [mediaType, setMediaType] = useState<"all" | "movie" | "tv">("all");
  const [sort, setSort] = useState<SortKey>(() => readSavedSort());
  const [localQuery, setLocalQuery] = useState("");

  const [items, setItems] = useState<LibraryListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<LibraryListResponse["counts"] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const requestSeqRef = useRef(0);

  const loadSpotlight = useCallback(async () => {
    const watching = await api.listLibrary({ status: "watching", type: "tv", limit: 8 });
    if (watching.items.length > 0) {
      setSpotlightList(watching.items);
      return;
    }
    const fallback = await api.listLibrary({ liked: true, limit: 6 });
    setSpotlightList(fallback.items);
  }, []);

  const loadFirstPage = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const res = await api.listLibrary({
        status: tab === "liked" ? "all" : tab,
        liked: tab === "liked",
        type: mediaType,
        sort,
        q: localQuery.trim() || undefined,
        limit: PAGE_SIZE,
        offset: 0,
      });
      if (seq !== requestSeqRef.current) return;
      setItems(res.items);
      setTotal(res.total);
      setCounts(res.counts);
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, [tab, mediaType, sort, localQuery]);

  const loadNextPage = useCallback(async () => {
    if (loading || loadingMore || items.length >= total) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);
    try {
      const res = await api.listLibrary({
        status: tab === "liked" ? "all" : tab,
        liked: tab === "liked",
        type: mediaType,
        sort,
        q: localQuery.trim() || undefined,
        limit: PAGE_SIZE,
        offset: items.length,
      });
      if (seq !== requestSeqRef.current) return;
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        const extra = res.items.filter((x) => !seen.has(x.id));
        return [...prev, ...extra];
      });
      setTotal(res.total);
      setCounts(res.counts);
    } finally {
      if (seq === requestSeqRef.current) setLoadingMore(false);
    }
  }, [loading, loadingMore, items.length, total, tab, mediaType, sort, localQuery]);

  useEffect(() => {
    void loadSpotlight();
  }, [loadSpotlight]);

  useEffect(() => {
    void loadFirstPage();
  }, [loadFirstPage]);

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

  function handleSortChange(nextSort: SortKey) {
    setSort(nextSort);
    try {
      window.localStorage.setItem(SORT_STORAGE_KEY, nextSort);
    } catch {
      // Ignore storage access errors
    }
  }

  const spot = spotlightList[spotIdx] ?? spotlightList[0] ?? null;

  async function handleAdvance(item: LibraryListItem) {
    if (advancing) return;
    setAdvancing(true);
    try {
      await api.watch(item.id, { next: true });
      await Promise.all([loadSpotlight(), loadFirstPage()]);
    } finally {
      setAdvancing(false);
    }
  }

  async function handleToggleLike(item: LibraryListItem) {
    const nextLiked = !item.liked;
    setSpotlightList((prev) => prev.map((x) => (x.id === item.id ? { ...x, liked: nextLiked } : x)));
    setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, liked: nextLiked } : x)));
    setCounts((prev) =>
      prev ? { ...prev, liked: prev.liked + (nextLiked ? 1 : -1) } : prev
    );
    await api.patchLibrary(item.id, { liked: nextLiked });
  }

  const spotBackdrop = spot ? tmdbImg(spot.backdropPath || spot.posterPath, "w1280") : null;
  const spotDone = spot?.progress?.watchedEpisodes ?? 0;
  const spotTotal = spot?.progress?.totalEpisodes ?? 0;
  const spotPct = spotTotal > 0 ? Math.min(100, Math.round((spotDone / spotTotal) * 100)) : 0;
  const spotSegs = Math.min(Math.max(spotTotal, 1), 24);
  const spotNext = spot?.progress?.nextEpisode ?? null;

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
              onClick={() => onOpenDetail(spot.id)}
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
                  onClick={() => onOpenDetail(spot.id)}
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

              <button type="button" className="btn-more" onClick={() => onOpenDetail(spot.id)}>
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
                    onClick={() => setSpotIdx(idx)}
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
          {TABS.map((t) => {
            const count = counts?.[t.key];
            return (
              <button
                key={t.key}
                type="button"
                className={`tab-btn ${tab === t.key ? "active" : ""}`}
                onClick={() => setTab(t.key)}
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
              value={localQuery}
              onChange={(e) => setLocalQuery(e.target.value)}
            />
            <select
              className="compact-select"
              aria-label="筛选电影或剧集"
              value={mediaType}
              onChange={(e) => setMediaType(e.target.value as "all" | "movie" | "tv")}
            >
              <option value="all">全部类型</option>
              <option value="movie">电影</option>
              <option value="tv">剧集</option>
            </select>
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
                      onClick={() => onOpenDetail(item.id)}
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
