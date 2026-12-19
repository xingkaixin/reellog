import { useCanGoBack, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { ArrowLeft, LogOut, Search, X } from "lucide-react";

interface HeaderProps {
  syncedCount: number;
  authRequired: boolean;
  onLogout: () => void;
}

const APERTURE_ANGLES = [0, 36, 72, 108, 144, 180, 216, 252, 288, 324];

export function Header({ syncedCount, authRequired, onLogout }: HeaderProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const router = useRouter();
  const canGoBack = useCanGoBack();

  const isHome = pathname === "/";
  const isDiary = pathname === "/diary";
  const isSearch = pathname === "/search";
  const isDetail = pathname.startsWith("/media/");
  const isOverlay = isHome || isDetail;

  function handleBack() {
    if (canGoBack) {
      router.history.back();
    } else {
      void navigate({ to: "/", search: {} });
    }
  }

  return (
    <header className={`site-header ${isOverlay ? "overlay" : ""}`}>
      {isDetail && (
        <button type="button" onClick={handleBack} aria-label="返回" title="返回">
          <ArrowLeft size={20} />
        </button>
      )}

      <button
        type="button"
        className="logo-btn"
        onClick={() => void navigate({ to: "/", search: {} })}
      >
        <svg viewBox="0 0 40 40" width="30" height="30" aria-hidden="true">
          {APERTURE_ANGLES.map((deg) => (
            <path
              key={deg}
              fill="currentColor"
              transform={`rotate(${deg} 20 20)`}
              d="M17 1h7l-3 12h-4z"
            />
          ))}
        </svg>
        <span>ReelLog</span>
      </button>

      <button
        type="button"
        className={`nav-link ${isHome ? "active" : ""}`}
        onClick={() => void navigate({ to: "/", search: {} })}
      >
        我的片库
      </button>
      <button
        type="button"
        className={`nav-link ${isDiary ? "active" : ""}`}
        onClick={() => void navigate({ to: "/diary" })}
      >
        观影手记
      </button>

      <span className="push" />

      <span className="sync-pill">
        <span className="sync-dot" />
        <span>TMDB 已同步 {syncedCount}</span>
      </span>

      {isSearch ? (
        <button type="button" className="find-btn" onClick={handleBack} aria-label="关闭搜索">
          <X size={19} />
          <span>关闭</span>
        </button>
      ) : (
        <button
          type="button"
          className="find-btn"
          onClick={() => void navigate({ to: "/search", search: {} })}
        >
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
