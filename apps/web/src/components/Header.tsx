import { ArrowLeft, LogOut, Search, X } from "lucide-react";

export type RouteView =
  | { kind: "home" }
  | { kind: "search" }
  | { kind: "diary" }
  | { kind: "detail"; id: number };

interface HeaderProps {
  route: RouteView;
  syncedCount: number;
  authRequired: boolean;
  onNavigate: (next: RouteView) => void;
  onBack: () => void;
  onLogout: () => void;
}

const APERTURE_ANGLES = [0, 36, 72, 108, 144, 180, 216, 252, 288, 324];

export function Header({
  route,
  syncedCount,
  authRequired,
  onNavigate,
  onBack,
  onLogout,
}: HeaderProps) {
  const isOverlay = route.kind === "home" || route.kind === "detail";

  return (
    <header className={`site-header ${isOverlay ? "overlay" : ""}`}>
      {route.kind === "detail" && (
        <button type="button" onClick={onBack} aria-label="返回" title="返回">
          <ArrowLeft size={20} />
        </button>
      )}

      <button type="button" className="logo-btn" onClick={() => onNavigate({ kind: "home" })}>
        <svg viewBox="0 0 40 40" width="30" height="30" aria-hidden="true">
          {APERTURE_ANGLES.map((deg) => (
            <path key={deg} fill="currentColor" transform={`rotate(${deg} 20 20)`} d="M17 1h7l-3 12h-4z" />
          ))}
        </svg>
        <span>ReelLog</span>
      </button>

      <button
        type="button"
        className={`nav-link ${route.kind === "home" ? "active" : ""}`}
        onClick={() => onNavigate({ kind: "home" })}
      >
        我的片库
      </button>
      <button
        type="button"
        className={`nav-link ${route.kind === "diary" ? "active" : ""}`}
        onClick={() => onNavigate({ kind: "diary" })}
      >
        观影手记
      </button>

      <span className="push" />

      <span className="sync-pill">
        <span className="sync-dot" />
        <span>TMDB 已同步 {syncedCount}</span>
      </span>

      {route.kind === "search" ? (
        <button type="button" className="find-btn" onClick={onBack} aria-label="关闭搜索">
          <X size={19} />
          <span>关闭</span>
        </button>
      ) : (
        <button type="button" className="find-btn" onClick={() => onNavigate({ kind: "search" })}>
          <Search size={18} />
          <span>搜片</span>
        </button>
      )}

      {authRequired && (
        <button type="button" onClick={onLogout} title="退出登录" aria-label="退出登录">
          <LogOut size={17} />
        </button>
      )}
    </header>
  );
}
