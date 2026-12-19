import { useId } from "react";
import {
  Bookmark,
  Calendar,
  Check,
  CircleOff,
  Clapperboard,
  Clock,
  Layers,
  Play,
} from "lucide-react";
import { formatYear, type LibraryStatus, type MediaType } from "../api";

interface TmdbRatingBadgeProps {
  voteAverage: number | null | undefined;
  compact?: boolean;
}

export function TmdbRatingBadge({ voteAverage, compact = false }: TmdbRatingBadgeProps) {
  const gradId = useId();
  if (!voteAverage || voteAverage <= 0) return null;
  const score = voteAverage.toFixed(1);

  return (
    <span
      className={`tmdb-rating ${compact ? "compact" : ""}`}
      data-tip={`TMDB 评分 ${score} / 10`}
      aria-label={`TMDB 评分 ${score}`}
    >
      <svg
        className="tmdb-mark"
        width={compact ? 18 : 22}
        height={compact ? 10 : 12}
        viewBox="0 0 28 14"
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="7" x2="28" y2="7" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#90cea1" />
            <stop offset="100%" stopColor="#01b4e4" />
          </linearGradient>
        </defs>
        <rect x="0.5" y="2.5" width="16" height="9" rx="4.5" fill={`url(#${gradId})`} />
        <circle cx="23" cy="7" r="4.5" fill="#01b4e4" />
      </svg>
      <span>{score}</span>
    </span>
  );
}

interface MediaMetaStripProps {
  mediaType: MediaType;
  releaseDate: string | null | undefined;
  runtimeMinutes?: number | null;
  seasonCount?: number | null;
  episodeCount?: number | null;
  genres?: string[];
  voteAverage?: number | null;
  compact?: boolean;
}

export function MediaMetaStrip({
  mediaType,
  releaseDate,
  runtimeMinutes,
  seasonCount,
  episodeCount,
  genres = [],
  voteAverage,
  compact = false,
}: MediaMetaStripProps) {
  const year = formatYear(releaseDate);
  const isTv = mediaType === "tv";
  const iconSize = compact ? 12 : 13;

  return (
    <div className={`meta-strip ${compact ? "compact" : ""}`}>
      <TmdbRatingBadge voteAverage={voteAverage} compact={compact} />
      {year && (
        <span className="meta-item">
          <Calendar size={iconSize} aria-hidden="true" />
          <span>{year}</span>
        </span>
      )}
      {isTv && seasonCount ? (
        <span className="meta-item">
          <Layers size={iconSize} aria-hidden="true" />
          <span>
            {seasonCount} 季{episodeCount ? ` · ${episodeCount} 集` : ""}
          </span>
        </span>
      ) : null}
      {!isTv && runtimeMinutes ? (
        <span className="meta-item">
          <Clock size={iconSize} aria-hidden="true" />
          <span>{runtimeMinutes} 分钟</span>
        </span>
      ) : null}
      {genres.length > 0 && (
        <span className="meta-item meta-genres">
          <Clapperboard size={iconSize} aria-hidden="true" />
          <span>{genres.join(" / ")}</span>
        </span>
      )}
    </div>
  );
}

interface StatusCapsuleProps {
  mediaType: MediaType;
  status: LibraryStatus | null | undefined;
  disabled?: boolean;
  onChange: (next: LibraryStatus) => void;
}

const MOVIE_SLOTS: LibraryStatus[] = ["watchlist", "watched"];
const TV_SLOTS: LibraryStatus[] = ["watchlist", "watching", "watched", "dropped"];

function statusTip(state: LibraryStatus, active: boolean, isTv: boolean): string {
  switch (state) {
    case "watchlist":
      return active ? "已在想看 · 观看后自动移出" : "想看 · 加入片单";
    case "watching":
      return active ? "在追中 · 正在追更" : "在追 · 开始或恢复追剧";
    case "watched":
      if (isTv) return active ? "已看 · 全剧已看完" : "已看 · 标为全剧看完";
      return active ? "已看 · 已自动移出想看" : "标为已看 · 自动移出想看";
    case "dropped":
      return active ? "已弃坑 · 不再继续追" : "弃坑 · 停止追剧";
  }
}

export function StatusCapsule({ mediaType, status, disabled, onChange }: StatusCapsuleProps) {
  const isTv = mediaType === "tv";
  const slots = isTv ? TV_SLOTS : MOVIE_SLOTS;

  return (
    <div
      className="status-capsule"
      role="radiogroup"
      aria-label={isTv ? "追剧状态" : "观看状态"}
    >
      {slots.map((st) => {
        const active = status === st;
        const tip = statusTip(st, active, isTv);
        return (
          <button
            key={st}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={tip}
            data-state={st}
            data-tip={tip}
            disabled={disabled}
            className={`status-slot ${active ? "active" : ""}`}
            onClick={() => onChange(st)}
          >
            {st === "watchlist" && <Bookmark size={16} fill={active ? "currentColor" : "none"} />}
            {st === "watching" && <Play size={15} fill={active ? "currentColor" : "none"} />}
            {st === "watched" && <Check size={17} />}
            {st === "dropped" && <CircleOff size={16} />}
          </button>
        );
      })}
    </div>
  );
}
