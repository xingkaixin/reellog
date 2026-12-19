import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ChevronRight, Heart, PenLine, Search, X } from "lucide-react";
import {
  api,
  formatYear,
  STATUS_LABELS,
  tmdbImg,
  type LibraryStatus,
  type TmdbPreviewDetail,
  type TmdbSearchResult,
} from "../api";
import { searchRoute, type MediaFilterType } from "../router";
import { MediaMetaStrip, StatusCapsule, TmdbRatingBadge } from "./MediaWidgets";
import { NoteModal } from "./NoteModal";

interface SearchSnapshot {
  results: TmdbSearchResult[];
  selected: TmdbSearchResult | null;
  preview: TmdbPreviewDetail | null;
}

const searchCache = new Map<string, SearchSnapshot>();

function makeSearchKey(q: string, type: MediaFilterType): string {
  return `${q.trim()}|${type}`;
}

export function SearchView() {
  const navigate = useNavigate();
  const search = searchRoute.useSearch();

  const urlQuery = search.q ?? "";
  const searchType: MediaFilterType = search.type ?? "all";
  const cacheKey = makeSearchKey(urlQuery, searchType);
  const initialSnap = urlQuery.trim() ? searchCache.get(cacheKey) : undefined;

  const [queryInput, setQueryInput] = useState(urlQuery);
  const [results, setResults] = useState<TmdbSearchResult[]>(() => initialSnap?.results ?? []);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<TmdbSearchResult | null>(
    () => initialSnap?.selected ?? null
  );
  const [preview, setPreview] = useState<TmdbPreviewDetail | null>(
    () => initialSnap?.preview ?? null
  );
  const [saving, setSaving] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setQueryInput(urlQuery);
  }, [urlQuery]);

  useEffect(() => {
    if (queryInput.trim() === urlQuery.trim()) return;
    const timer = window.setTimeout(() => {
      const trimmed = queryInput.trim();
      void navigate({
        to: "/search",
        search: (prev) => ({ ...prev, q: trimmed || undefined }),
        replace: true,
        resetScroll: false,
      });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [queryInput, urlQuery, navigate]);

  useEffect(() => {
    const trimmed = urlQuery.trim();
    if (!trimmed) {
      setResults([]);
      setSelected(null);
      setPreview(null);
      setError(null);
      return;
    }

    const cached = searchCache.get(cacheKey);
    if (cached) {
      setResults(cached.results);
      setSelected(cached.selected);
      setPreview(cached.preview);
      setError(null);
    }

    let cancelled = false;
    setSearching(!cached);
    setError(null);
    api
      .searchTmdb(trimmed, searchType)
      .then((res) => {
        if (cancelled) return;
        setResults(res.results);
        setSelected((prev) => {
          const kept =
            prev &&
            res.results.find((r) => r.tmdbId === prev.tmdbId && r.mediaType === prev.mediaType);
          const nextSelected = kept ?? res.results[0] ?? null;
          searchCache.set(cacheKey, {
            results: res.results,
            selected: nextSelected,
            preview: kept ? (cached?.preview ?? null) : null,
          });
          return nextSelected;
        });
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setSearching(false);
      });

    return () => {
      cancelled = true;
    };
  }, [urlQuery, searchType, cacheKey]);

  useEffect(() => {
    if (!selected) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    api
      .previewTmdb(selected.mediaType, selected.tmdbId)
      .then((detail) => {
        if (cancelled) return;
        setPreview(detail);
        const cur = searchCache.get(cacheKey);
        if (cur) {
          searchCache.set(cacheKey, { ...cur, selected, preview: detail });
        }
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selected?.mediaType, selected?.tmdbId, cacheKey]);

  function handleTypeChange(nextType: MediaFilterType) {
    void navigate({
      to: "/search",
      search: (prev) => ({ ...prev, type: nextType === "all" ? undefined : nextType }),
      replace: true,
      resetScroll: false,
    });
  }

  function handleSelect(item: TmdbSearchResult) {
    setSelected(item);
    const cur = searchCache.get(cacheKey);
    if (cur) {
      searchCache.set(cacheKey, { ...cur, selected: item });
    }
  }

  async function saveAction(payload: { status?: LibraryStatus | null; liked?: boolean; note?: string }) {
    if (!selected || saving) return;
    setSaving(true);
    try {
      const detail = await api.upsertFromTmdb(selected.mediaType, selected.tmdbId, payload);
      const inLibrary = Boolean(detail.library);
      const nextStatus = detail.library?.status ?? null;
      const nextLiked = detail.library?.liked ?? false;
      const localId = detail.media.id;

      const nextResults = results.map((r) =>
        r.tmdbId === selected.tmdbId && r.mediaType === selected.mediaType
          ? { ...r, inLibrary, localId, status: nextStatus, liked: nextLiked }
          : r
      );
      const nextSelected = {
        ...selected,
        inLibrary,
        localId,
        status: nextStatus,
        liked: nextLiked,
      };
      const nextPreview = preview
        ? { ...preview, inLibrary, localId, status: nextStatus, liked: nextLiked }
        : null;

      setResults(nextResults);
      setSelected(nextSelected);
      setPreview(nextPreview);
      searchCache.set(cacheKey, {
        results: nextResults,
        selected: nextSelected,
        preview: nextPreview,
      });
    } finally {
      setSaving(false);
    }
  }

  const active = preview ?? selected;
  const bgUrl = active ? tmdbImg(active.backdropPath || active.posterPath, "w1280") : null;

  return (
    <section className="search-page">
      <div className="query-bar">
        <Search size={28} />
        <input
          type="text"
          autoFocus={!urlQuery}
          value={queryInput}
          onChange={(e) => setQueryInput(e.target.value)}
          placeholder="输入电影或剧集名，实时检索 TMDB..."
          aria-label="搜索 TMDB"
        />
        {queryInput && (
          <button
            type="button"
            className="btn-circle sm"
            onClick={() => {
              setQueryInput("");
              void navigate({
                to: "/search",
                search: (prev) => ({ ...prev, q: undefined }),
                replace: true,
                resetScroll: false,
              });
            }}
            aria-label="清空"
          >
            <X size={16} />
          </button>
        )}
        <span className="query-badge">TMDB</span>
      </div>

      <div className="filters-bar">
        {(
          [
            ["all", "全部"],
            ["movie", "电影"],
            ["tv", "剧集"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={`tab-btn ${searchType === k ? "active" : ""}`}
            onClick={() => handleTypeChange(k)}
          >
            {label}
          </button>
        ))}
        <span className="push" />
        <small>仅实时预览，标记状态、喜欢或写短评后收录入库</small>
      </div>

      {error && <div className="empty-state">{error}</div>}

      {!urlQuery.trim() && !queryInput.trim() ? (
        <div className="empty-state">输入片名、剧名或英文原名，即可直接从 TMDB 预览并按需加入资料库。</div>
      ) : searching && results.length === 0 ? (
        <div className="empty-state">正在搜索 TMDB...</div>
      ) : results.length === 0 ? (
        <div className="empty-state">没有找到匹配的片名，换个关键词试试。</div>
      ) : (
        <div className="search-grid">
          <div className="match-list">
            {results.map((item) => {
              const poster = tmdbImg(item.posterPath, "w185");
              const isSelected =
                selected?.tmdbId === item.tmdbId && selected?.mediaType === item.mediaType;
              return (
                <button
                  key={`${item.mediaType}-${item.tmdbId}`}
                  type="button"
                  className={`match-row ${isSelected ? "selected" : ""}`}
                  onClick={() => handleSelect(item)}
                >
                  <div className="match-poster">
                    {poster ? (
                      <img src={poster} alt={item.title} loading="lazy" />
                    ) : (
                      <div className="poster-fallback" style={{ fontSize: 11, padding: 6 }}>
                        {item.title}
                      </div>
                    )}
                  </div>
                  <div className="match-meta">
                    <strong>{item.title}</strong>
                    <div className="match-sub-row">
                      <small>
                        {formatYear(item.releaseDate)} · {item.mediaType === "movie" ? "电影" : "剧集"}
                      </small>
                      <TmdbRatingBadge voteAverage={item.voteAverage} compact />
                    </div>
                  </div>
                  <small className={item.inLibrary ? "owned" : ""}>
                    {item.inLibrary
                      ? item.status && item.status !== "none" && item.status !== "dropped"
                        ? `已收录 · ${STATUS_LABELS[item.status]}`
                        : "已收录"
                      : "未收录"}
                  </small>
                </button>
              );
            })}
          </div>

          {active && (
            <div className="preview-stage">
              {bgUrl && (
                <div className="preview-stage-bg" style={{ backgroundImage: `url(${bgUrl})` }} />
              )}
              <div className="preview-stage-scrim" />
              <div className="preview-content">
                <small className={active.inLibrary ? "owned" : ""}>
                  {active.inLibrary
                    ? active.status && active.status !== "none" && active.status !== "dropped"
                      ? `已收录 · ${STATUS_LABELS[active.status]}`
                      : "已收录"
                    : "TMDB 实时预览 · 尚未写入本地库"}
                </small>
                <h2 className="preview-title">{active.title}</h2>
                <MediaMetaStrip
                  mediaType={active.mediaType}
                  releaseDate={active.releaseDate}
                  runtimeMinutes={preview?.runtimeMinutes}
                  seasonCount={preview?.seasonCount}
                  episodeCount={preview?.episodeCount}
                  genres={preview?.genres?.slice(0, 3) ?? []}
                  voteAverage={active.voteAverage}
                />
                {preview?.directors?.length ? (
                  <small style={{ marginTop: 8 }}>
                    {active.mediaType === "movie" ? "导演" : "主创"}：{preview.directors.join(" / ")}
                  </small>
                ) : null}
                {active.overview && <p className="preview-overview">{active.overview}</p>}

                <div className="action-dock" role="toolbar" aria-label="快捷收录操作">
                  <StatusCapsule
                    mediaType={active.mediaType}
                    status={active.status}
                    disabled={saving}
                    onChange={(st) => void saveAction({ status: st })}
                  />
                  <button
                    type="button"
                    disabled={saving}
                    className={`icon-btn like-btn ${active.liked ? "active" : ""}`}
                    onClick={() => void saveAction({ liked: !active.liked })}
                    aria-label={active.liked ? "取消喜欢" : "喜欢"}
                    data-tip={active.liked ? "已喜欢 · 点击取消" : "喜欢 · 独立标记"}
                  >
                    <Heart size={17} fill={active.liked ? "currentColor" : "none"} />
                  </button>
                  <span className="dock-divider" aria-hidden="true" />
                  <button
                    type="button"
                    disabled={saving}
                    className="icon-btn utility"
                    onClick={() => setNoteOpen(true)}
                    aria-label="写短评并收录"
                    data-tip="写短评并收录"
                  >
                    <PenLine size={16} />
                  </button>
                </div>

                {active.inLibrary && active.localId && (
                  <button
                    type="button"
                    className="btn-more"
                    style={{ paddingLeft: 0, marginTop: 8 }}
                    onClick={() =>
                      void navigate({
                        to: "/media/$mediaId",
                        params: { mediaId: String(active.localId!) },
                      })
                    }
                  >
                    <span>打开片库详情</span>
                    <ChevronRight size={15} />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {noteOpen && active && (
        <NoteModal
          title={`${active.title} · 写短评并收录`}
          onClose={() => setNoteOpen(false)}
          onSubmit={async ({ content }) => {
            await saveAction({ note: content });
            setNoteOpen(false);
          }}
        />
      )}
    </section>
  );
}
