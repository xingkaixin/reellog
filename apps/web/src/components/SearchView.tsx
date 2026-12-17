import { useEffect, useState } from "react";
import { Bookmark, Check, ChevronRight, Clock, Heart, PenLine, Search, X } from "lucide-react";
import {
  api,
  formatYear,
  STATUS_LABELS,
  tmdbImg,
  type LibraryStatus,
  type TmdbPreviewDetail,
  type TmdbSearchResult,
} from "../api";
import { NoteModal } from "./NoteModal";

interface SearchViewProps {
  onOpenDetail: (id: number) => void;
}

export function SearchView({ onOpenDetail }: SearchViewProps) {
  const [query, setQuery] = useState("");
  const [searchType, setSearchType] = useState<"all" | "movie" | "tv">("all");
  const [results, setResults] = useState<TmdbSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<TmdbSearchResult | null>(null);
  const [preview, setPreview] = useState<TmdbPreviewDetail | null>(null);
  const [saving, setSaving] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setSelected(null);
      setPreview(null);
      setError(null);
      return;
    }

    const timer = setTimeout(() => {
      setSearching(true);
      setError(null);
      api
        .searchTmdb(trimmed, searchType)
        .then((res) => {
          setResults(res.results);
          setSelected(res.results[0] ?? null);
        })
        .catch((err) => setError(err instanceof Error ? err.message : String(err)))
        .finally(() => setSearching(false));
    }, 320);

    return () => clearTimeout(timer);
  }, [query, searchType]);

  useEffect(() => {
    if (!selected) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    api
      .previewTmdb(selected.mediaType, selected.tmdbId)
      .then((detail) => {
        if (!cancelled) setPreview(detail);
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selected?.mediaType, selected?.tmdbId]);

  async function saveAction(payload: { status?: LibraryStatus; liked?: boolean; note?: string }) {
    if (!selected || saving) return;
    setSaving(true);
    try {
      const detail = await api.upsertFromTmdb(selected.mediaType, selected.tmdbId, payload);
      const nextStatus = detail.library?.status ?? null;
      const nextLiked = detail.library?.liked ?? false;
      const localId = detail.media.id;

      setResults((prev) =>
        prev.map((r) =>
          r.tmdbId === selected.tmdbId && r.mediaType === selected.mediaType
            ? { ...r, inLibrary: true, localId, status: nextStatus, liked: nextLiked }
            : r
        )
      );
      setSelected((prev) =>
        prev ? { ...prev, inLibrary: true, localId, status: nextStatus, liked: nextLiked } : prev
      );
      setPreview((prev) =>
        prev ? { ...prev, inLibrary: true, localId, status: nextStatus, liked: nextLiked } : prev
      );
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
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="输入电影或剧集名，实时检索 TMDB..."
          aria-label="搜索 TMDB"
        />
        {query && (
          <button
            type="button"
            className="btn-circle sm"
            onClick={() => setQuery("")}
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
            onClick={() => setSearchType(k)}
          >
            {label}
          </button>
        ))}
        <span className="push" />
        <small>仅实时预览，标记状态、喜欢或写短评后收录入库</small>
      </div>

      {error && <div className="empty-state">{error}</div>}

      {!query.trim() ? (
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
                  onClick={() => setSelected(item)}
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
                    <small>
                      {formatYear(item.releaseDate)} · {item.mediaType === "movie" ? "电影" : "剧集"}
                      {item.voteAverage ? ` · TMDB ${item.voteAverage.toFixed(1)}` : ""}
                    </small>
                  </div>
                  <small className={item.inLibrary ? "owned" : ""}>
                    {item.inLibrary && item.status ? `已收录 · ${STATUS_LABELS[item.status]}` : "未收录"}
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
                  {active.inLibrary && active.status
                    ? `已收录 · ${STATUS_LABELS[active.status]}`
                    : "TMDB 实时预览 · 尚未写入本地库"}
                </small>
                <h2>{active.title}</h2>
                <div style={{ color: "var(--color-text-secondary)", fontSize: 14 }}>
                  {formatYear(active.releaseDate)} · {active.mediaType === "movie" ? "电影" : "剧集"}
                  {preview?.genres?.length ? ` · ${preview.genres.slice(0, 3).join(" / ")}` : ""}
                  {active.voteAverage ? ` · TMDB ${active.voteAverage.toFixed(1)}` : ""}
                </div>
                {preview?.directors?.length ? (
                  <small style={{ marginTop: 6 }}>
                    {active.mediaType === "movie" ? "导演" : "主创"}：{preview.directors.join(" / ")}
                  </small>
                ) : null}
                {active.overview && <p className="preview-overview">{active.overview}</p>}

                <div className="actions-row">
                  <button
                    type="button"
                    disabled={saving}
                    className={
                      active.status === "watchlist" || !active.status ? "btn-primary" : "btn-glass"
                    }
                    onClick={() => void saveAction({ status: "watchlist" })}
                  >
                    <Bookmark size={15} />
                    <span>想看</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    className={active.status === "watching" ? "btn-primary" : "btn-glass"}
                    onClick={() => void saveAction({ status: "watching" })}
                  >
                    <Clock size={15} />
                    <span>在看</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    className={active.status === "watched" ? "btn-primary" : "btn-glass"}
                    onClick={() => void saveAction({ status: "watched" })}
                  >
                    <Check size={15} />
                    <span>已看</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    className={`btn-glass ${active.liked ? "liked" : ""}`}
                    onClick={() => void saveAction({ liked: !active.liked })}
                  >
                    <Heart size={15} fill={active.liked ? "currentColor" : "none"} />
                    <span>{active.liked ? "已喜欢" : "喜欢"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    className="btn-glass"
                    onClick={() => setNoteOpen(true)}
                  >
                    <PenLine size={15} />
                    <span>写短评</span>
                  </button>
                </div>

                {active.inLibrary && active.localId && (
                  <button
                    type="button"
                    className="btn-more"
                    style={{ paddingLeft: 0, marginTop: 8 }}
                    onClick={() => onOpenDetail(active.localId!)}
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
