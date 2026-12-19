import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Check, Heart, PenLine, Plus, RefreshCw, Tag, Trash2, X } from "lucide-react";
import {
  api,
  formatDateShort,
  STATUS_LABELS,
  tmdbImg,
  type LibraryStatus,
  type MediaDetailResponse,
} from "../api";
import { MediaMetaStrip, StatusCapsule } from "./MediaWidgets";
import { NoteModal } from "./NoteModal";

interface DetailViewProps {
  mediaId: number;
}

const pad = (n: number) => String(n).padStart(2, "0");

function statusColorVar(status: LibraryStatus | null): string {
  switch (status) {
    case "watchlist":
      return "var(--color-watchlist)";
    case "watching":
      return "var(--color-accent)";
    case "watched":
      return "var(--color-watched)";
    default:
      return "var(--color-dropped)";
  }
}

export function DetailView({ mediaId }: DetailViewProps) {
  const [detail, setDetail] = useState<MediaDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [seasonNum, setSeasonNum] = useState<number>(1);
  const [refreshing, setRefreshing] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [feedback, setFeedback] = useState("");
  const feedbackTimerRef = useRef<number | null>(null);

  const showFeedback = useCallback((msg: string) => {
    setFeedback(msg);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => setFeedback(""), 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api.getDetail(mediaId);
      setDetail(d);
      if (d.media.mediaType === "tv" && d.seasons.length > 0) {
        const nextSeason = d.progress?.nextEpisode?.seasonNumber;
        const defaultSeason =
          nextSeason ??
          d.seasons.find((s) => s.seasonNumber > 0)?.seasonNumber ??
          d.seasons[0]!.seasonNumber;
        setSeasonNum(defaultSeason);
      }
    } finally {
      setLoading(false);
    }
  }, [mediaId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading || !detail) {
    return <div className="empty-state" style={{ padding: "120px var(--gutter)" }}>加载详情中...</div>;
  }

  const { media, library, genres, credits, tags, notes, watchEvents, seasons, progress } = detail;
  const isTv = media.mediaType === "tv";
  const activeStatus: "watchlist" | "watching" | "watched" | null =
    library && library.status !== "none" && library.status !== "dropped" ? library.status : null;
  const backdropUrl = tmdbImg(media.backdropPath || media.posterPath, "w1280");
  const posterUrl = tmdbImg(media.posterPath, "w500");
  const ambientUrl = tmdbImg(media.posterPath || media.backdropPath, "w185");

  const done = progress?.watchedEpisodes ?? 0;
  const total = progress?.totalEpisodes ?? 0;
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const segs = Math.min(Math.max(total, 1), 24);

  const currentSeason = seasons.find((s) => s.seasonNumber === seasonNum) ?? seasons[0];
  const directors = credits.filter((c) => c.roleType === "director" || c.roleType === "creator");
  const cast = credits.filter((c) => c.roleType === "cast").slice(0, 8);
  const displayCredits = [...directors.slice(0, 2), ...cast].slice(0, 8);

  const showOriginal =
    Boolean(media.originalTitle) &&
    media.originalTitle!.trim().toLowerCase() !== media.title.trim().toLowerCase();

  const meterNote =
    activeStatus === "watched"
      ? "全剧已看完"
      : activeStatus === "watching"
        ? progress?.nextEpisode
          ? `正在追第 ${progress.nextEpisode.seasonNumber} 季`
          : "在追中"
        : activeStatus === "watchlist"
          ? "在想看清单中"
          : done > 0
            ? "未在追 · 保留当前进度"
            : "未在追";

  const mobileStatusLabel = activeStatus
    ? STATUS_LABELS[activeStatus]
    : isTv && done > 0
      ? "不再追更"
      : "未加入片单";

  async function handleStatusChange(next: "watchlist" | "watching" | "watched" | null) {
    const prev = activeStatus;
    const updated = await api.patchLibrary(media.id, { status: next });
    setDetail(updated);
    if (next === null) {
      if (prev === "watchlist") showFeedback("已取消想看");
      else if (prev === "watching") showFeedback(done > 0 ? "已不再追更 · 进度已保留" : "已取消在追");
      else if (prev === "watched") showFeedback("已取消已看");
    } else if (next === "watched") {
      showFeedback(prev === "watchlist" ? "已标为已看 · 已自动移出想看" : "已标为已看");
    } else if (next === "watching") {
      showFeedback(prev === null && done > 0 ? "已恢复追剧" : "已标为在追");
    } else {
      showFeedback("已加入想看");
    }
  }

  async function handleLike() {
    const nextLiked = !library?.liked;
    const updated = await api.patchLibrary(media.id, { liked: nextLiked });
    setDetail(updated);
    showFeedback(nextLiked ? "已标为喜欢" : "已取消喜欢");
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      const updated = await api.refreshTmdb(media.id);
      setDetail(updated);
      showFeedback("已从 TMDB 刷新元数据");
    } finally {
      setRefreshing(false);
    }
  }

  async function handleToggleEpisode(sNum: number, eNum: number) {
    const updated = await api.watch(media.id, {
      seasonNumber: sNum,
      episodeNumber: eNum,
      toggle: true,
    });
    setDetail(updated);
  }

  async function handleMarkSeason(sNum: number) {
    const updated = await api.watch(media.id, { seasonNumber: sNum, all: true });
    setDetail(updated);
    showFeedback(`第 ${sNum} 季已全部标为已看`);
  }

  async function handleRewatch() {
    const updated = await api.watch(media.id, {});
    setDetail(updated);
    showFeedback("已记录重看");
  }

  async function handleDeleteEvent(eventId: number) {
    const updated = await api.deleteWatchEvent(eventId);
    setDetail(updated);
  }

  async function handleAddTag(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = tagInput.trim();
    if (!trimmed) return;
    const updated = await api.addTag(media.id, trimmed);
    setDetail(updated);
    setTagInput("");
    setTagOpen(false);
  }

  async function handleRemoveTag(name: string) {
    const updated = await api.removeTag(media.id, name);
    setDetail(updated);
  }

  return (
    <div className="detail-page">
      {ambientUrl && (
        <div className="detail-ambient" aria-hidden="true">
          <div className="detail-ambient-img" style={{ backgroundImage: `url(${ambientUrl})` }} />
          <div className="detail-ambient-veil" />
        </div>
      )}
      <section className="stage detail">
        {backdropUrl && (
          <div className="stage-bg" style={{ backgroundImage: `url(${backdropUrl})` }} />
        )}
        <div className="stage-scrim" />

        <div className="lead">
          <div className="title-block">
            <h1 className="detail-title">{media.title}</h1>
            {showOriginal && <span className="detail-original">{media.originalTitle}</span>}
          </div>

          <MediaMetaStrip
            mediaType={media.mediaType}
            releaseDate={media.releaseDate}
            runtimeMinutes={media.runtimeMinutes}
            seasonCount={media.seasonCount}
            episodeCount={total || media.episodeCount}
            genres={genres.map((g) => g.name)}
            voteAverage={media.voteAverage}
          />

          {media.overview && <p className="detail-overview">{media.overview}</p>}

          {isTv && total > 0 && (
            <div className="meter-row">
              <span
                className="meter-bar"
                style={
                  {
                    "--pc": `${pct}%`,
                    "--segs": segs,
                    "--meter-color": statusColorVar(activeStatus),
                  } as CSSProperties
                }
              />
              <span>
                {done} / {total} 集
              </span>
              <span className="meter-status-note">{meterNote}</span>
            </div>
          )}

          <div className="action-dock" role="toolbar" aria-label={isTv ? "剧集操作" : "电影操作"}>
            <StatusCapsule
              mediaType={media.mediaType}
              status={activeStatus}
              onChange={(st) => void handleStatusChange(st)}
            />

            <button
              type="button"
              className={`icon-btn like-btn ${library?.liked ? "active" : ""}`}
              onClick={() => void handleLike()}
              aria-label={library?.liked ? "取消喜欢" : "喜欢"}
              data-tip={library?.liked ? "已喜欢 · 点击取消" : "喜欢 · 独立于状态"}
            >
              <Heart size={17} fill={library?.liked ? "currentColor" : "none"} />
            </button>

            <span className="dock-divider" aria-hidden="true" />

            <button
              type="button"
              className="icon-btn utility"
              onClick={() => setNoteOpen(true)}
              aria-label="写短评"
              data-tip="写短评"
            >
              <PenLine size={16} />
            </button>

            <button
              type="button"
              className={`icon-btn utility ${refreshing ? "spinning" : ""}`}
              disabled={refreshing}
              onClick={() => void handleRefresh()}
              aria-label="刷新 TMDB 元数据"
              data-tip={refreshing ? "正在刷新 TMDB..." : "刷新 TMDB 元数据"}
            >
              <RefreshCw size={15} />
            </button>

            <button
              type="button"
              className="icon-btn utility"
              onClick={() => setTagOpen(true)}
              aria-label="添加标签"
              data-tip="添加自定义标签"
            >
              <Tag size={15} />
            </button>

            <span className={`dock-feedback ${feedback ? "show" : ""}`} aria-live="polite">
              {feedback}
            </span>
          </div>

          <div className="mobile-status-bar">
            <span
              className="mobile-status-dot"
              style={{ background: statusColorVar(activeStatus) }}
            />
            <span>
              {feedback || `当前状态：${mobileStatusLabel}`}
            </span>
          </div>

          {tags.length > 0 && (
            <div className="tags-strip">
              {tags.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className="tag-chip"
                  onClick={() => void handleRemoveTag(t.name)}
                  data-tip="点击移除标签"
                >
                  # {t.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {!isTv && posterUrl && (
          <div className="detail-poster-float">
            <img src={posterUrl} alt={media.title} />
          </div>
        )}
      </section>

      <div className="detail-columns">
        <div>
          {isTv && currentSeason ? (
            <section>
              <div className="section-bar">
                <h2>分集</h2>
                {seasons.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`tab-btn ${s.seasonNumber === currentSeason.seasonNumber ? "active" : ""}`}
                    onClick={() => setSeasonNum(s.seasonNumber)}
                  >
                    {s.seasonNumber === 0 ? "特别篇" : `第 ${s.seasonNumber} 季`}
                    <span className="tab-count">
                      {s.watchedCount}/{s.episodeCount}
                    </span>
                  </button>
                ))}
                <span className="push" />
                {currentSeason.watchedCount < currentSeason.episodeCount && (
                  <button
                    type="button"
                    className="inline-icon-action"
                    onClick={() => void handleMarkSeason(currentSeason.seasonNumber)}
                    aria-label="本季全标已看"
                    data-tip="本季全标已看"
                  >
                    <Check size={15} />
                  </button>
                )}
              </div>

              <div>
                {currentSeason.episodes.map((ep) => {
                  const stillUrl = tmdbImg(ep.stillPath, "w300");
                  return (
                    <div key={ep.id} className="episode-row">
                      <div className="episode-still">
                        {stillUrl ? (
                          <img src={stillUrl} alt={ep.name} loading="lazy" />
                        ) : (
                          <div className="episode-still-empty">
                            S{pad(ep.seasonNumber)}E{pad(ep.episodeNumber)}
                          </div>
                        )}
                      </div>
                      <div className="episode-info">
                        <small>
                          E{pad(ep.episodeNumber)}
                          {ep.runtimeMinutes ? ` · ${ep.runtimeMinutes} 分钟` : ""}
                          {ep.airDate ? ` · ${ep.airDate}` : ""}
                          {ep.watched && ep.source ? ` · ${ep.source}` : ""}
                        </small>
                        <strong>{ep.name}</strong>
                        {ep.overview && <p>{ep.overview}</p>}
                      </div>
                      <button
                        type="button"
                        className={`btn-circle ${ep.watched ? "done" : ""}`}
                        onClick={() => void handleToggleEpisode(ep.seasonNumber, ep.episodeNumber)}
                        aria-label={ep.watched ? `取消已看 ${ep.name}` : `标记已看 ${ep.name}`}
                        data-tip={ep.watched ? "取消本集已看" : "打卡本集已看"}
                      >
                        <Check size={17} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : (
            <section>
              <div className="section-bar">
                <h2>观看记录</h2>
                <small>{watchEvents.length} 次</small>
                <span className="push" />
                <button
                  type="button"
                  className="inline-icon-action"
                  onClick={() => void handleRewatch()}
                  aria-label="记录重看"
                  data-tip="记录一次重看"
                >
                  <Plus size={16} />
                </button>
              </div>
              <div className="events-rail">
                {watchEvents.length === 0 ? (
                  <div className="empty-state" style={{ padding: "18px 0" }}>
                    暂无观看记录
                  </div>
                ) : (
                  watchEvents.map((ev, idx) => (
                    <div key={ev.id} className="event-item">
                      <span className="event-date">
                        {ev.watchedAt ? formatDateShort(ev.watchedAt) : "历史记录"} · {ev.source}
                      </span>
                      <span>
                        {idx === watchEvents.length - 1
                          ? "首次观看"
                          : `第 ${watchEvents.length - idx} 次观看`}
                      </span>
                      <span className="push" />
                      <button
                        type="button"
                        onClick={() => void handleDeleteEvent(ev.id)}
                        data-tip="删除该条记录"
                        aria-label="删除该条记录"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>
          )}

          {displayCredits.length > 0 && (
            <section style={{ marginTop: 32 }}>
              <div className="section-bar">
                <h2>演职员</h2>
              </div>
              <div className="cast-grid">
                {displayCredits.map((c, idx) => {
                  const photo = tmdbImg(c.profilePath, "w185");
                  return (
                    <div key={`${c.id}-${idx}`} className="cast-card">
                      <div className="cast-avatar">
                        {photo ? (
                          <img src={photo} alt={c.name} loading="lazy" />
                        ) : (
                          <span>{c.name.slice(0, 1)}</span>
                        )}
                      </div>
                      <strong style={{ fontSize: 14 }}>{c.name}</strong>
                      <small>
                        {c.roleType === "director"
                          ? "导演"
                          : c.roleType === "creator"
                            ? "主创"
                            : c.characterName || "演员"}
                      </small>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        <aside>
          <div className="section-bar">
            <h2>我的短评</h2>
            <small>{notes.length} 条</small>
            <span className="push" />
            <button
              type="button"
              className="inline-icon-action"
              onClick={() => setNoteOpen(true)}
              aria-label="写短评"
              data-tip="写一条短评"
            >
              <PenLine size={15} />
            </button>
          </div>

          <div>
            {notes.length === 0 ? (
              <div className="empty-state" style={{ padding: "18px 0" }}>
                还没有短评，随时记下此刻的想法。
              </div>
            ) : (
              notes.map((n) => (
                <article key={n.id} className="note-entry">
                  <div className="note-entry-head">
                    <small>
                      {formatDateShort(n.createdAt)}
                      {n.seasonNumber !== null
                        ? n.episodeNumber !== null
                          ? `　S${pad(n.seasonNumber)}E${pad(n.episodeNumber)}`
                          : `　第 ${n.seasonNumber} 季`
                        : ""}
                    </small>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await api.deleteNote(n.id);
                        setDetail(res.detail);
                      }}
                      data-tip="删除短评"
                      aria-label="删除短评"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <p>{n.content}</p>
                </article>
              ))
            )}
          </div>
        </aside>
      </div>

      {noteOpen && (
        <NoteModal
          title={`${media.title} · 短评`}
          seasons={isTv ? seasons : undefined}
          onClose={() => setNoteOpen(false)}
          onSubmit={async ({ content, seasonNumber, episodeNumber }) => {
            const res = await api.addNote(media.id, { content, seasonNumber, episodeNumber });
            setDetail(res.detail);
            setNoteOpen(false);
          }}
        />
      )}

      {tagOpen && (
        <div className="modal-veil" onClick={() => setTagOpen(false)}>
          <form className="modal-card" onClick={(e) => e.stopPropagation()} onSubmit={handleAddTag}>
            <div className="section-bar">
              <h2>添加标签</h2>
              <span className="push" />
              <button type="button" onClick={() => setTagOpen(false)} aria-label="关闭">
                <X size={18} />
              </button>
            </div>
            <input
              type="text"
              autoFocus
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              placeholder="例如：年度十佳、二刷候选"
              required
            />
            <div className="actions-row" style={{ justifyContent: "flex-end" }}>
              <button type="submit" className="btn-primary">
                保存
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
