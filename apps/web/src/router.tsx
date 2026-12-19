import { useCallback, useEffect, useState } from "react";
import {
  Navigate,
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  useRouterState,
} from "@tanstack/react-router";
import { api } from "./api";
import { DetailView } from "./components/DetailView";
import { DiaryView } from "./components/DiaryView";
import { Header } from "./components/Header";
import { HomeView } from "./components/HomeView";
import { LoginView } from "./components/LoginView";
import { SearchView } from "./components/SearchView";

export type MediaFilterType = "all" | "movie" | "tv";
export type HomeStatusFilter = "watching" | "watchlist" | "watched";

export interface HomeSearch {
  type?: "movie" | "tv";
  status?: HomeStatusFilter;
  liked?: boolean;
  q?: string;
}

export interface SearchPageSearch {
  q?: string;
  type?: "movie" | "tv";
}

const VALID_TYPES = new Set<MediaFilterType>(["all", "movie", "tv"]);
const VALID_STATUS_FILTERS = new Set<HomeStatusFilter>(["watching", "watchlist", "watched"]);

function validateHomeSearch(search: Record<string, unknown>): HomeSearch {
  const rawType = typeof search.type === "string" ? (search.type as MediaFilterType) : undefined;
  const rawStatus =
    typeof search.status === "string" ? (search.status as HomeStatusFilter) : undefined;
  const rawLiked = search.liked === true || search.liked === "1" || search.liked === "true";
  const rawQ = typeof search.q === "string" ? search.q : undefined;
  const legacyTab = typeof search.tab === "string" ? search.tab : undefined;

  const out: HomeSearch = {};
  if (rawType === "movie" || rawType === "tv") out.type = rawType;

  const resolvedStatus =
    rawStatus && VALID_STATUS_FILTERS.has(rawStatus)
      ? rawStatus
      : legacyTab && VALID_STATUS_FILTERS.has(legacyTab as HomeStatusFilter)
        ? (legacyTab as HomeStatusFilter)
        : undefined;
  if (resolvedStatus && !(out.type === "movie" && resolvedStatus === "watching")) {
    out.status = resolvedStatus;
  }

  if (rawLiked || legacyTab === "liked") out.liked = true;
  if (rawQ && rawQ.trim()) out.q = rawQ;
  return out;
}

function validateSearchPageSearch(search: Record<string, unknown>): SearchPageSearch {
  const rawType = typeof search.type === "string" ? (search.type as MediaFilterType) : undefined;
  const rawQ = typeof search.q === "string" ? search.q : undefined;

  const out: SearchPageSearch = {};
  if (rawQ && rawQ.trim()) out.q = rawQ;
  if (rawType === "movie" || rawType === "tv") out.type = rawType;
  return out;
}

// Convert legacy hash URLs (e.g. /#/media/42) into clean history paths before router init.
function migrateLegacyHashUrl() {
  if (typeof window === "undefined") return;
  if (window.location.pathname !== "/" || !window.location.hash.startsWith("#/")) return;
  const target = window.location.hash.slice(1);
  if (target) {
    window.history.replaceState(window.history.state, "", target);
  }
}

migrateLegacyHashUrl();

function RootLayout() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [syncedCount, setSyncedCount] = useState(0);
  const [authState, setAuthState] = useState<{
    checked: boolean;
    authRequired: boolean;
    authenticated: boolean;
  }>({ checked: false, authRequired: false, authenticated: false });

  const checkAuth = useCallback(async () => {
    try {
      const status = await api.authStatus();
      setAuthState({
        checked: true,
        authRequired: status.authRequired,
        authenticated: status.authenticated,
      });
    } catch {
      setAuthState({ checked: true, authRequired: false, authenticated: true });
    }
  }, []);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (!authState.authenticated) return;
    api
      .health()
      .then((h) => setSyncedCount(h.syncedCount))
      .catch(() => {});
  }, [pathname, authState.authenticated]);

  async function handleLogout() {
    await api.logout();
    setAuthState((prev) => ({ ...prev, authenticated: false }));
  }

  if (!authState.checked) {
    return <div className="app-root" />;
  }

  if (authState.authRequired && !authState.authenticated) {
    return (
      <div className="app-root">
        <LoginView
          onSuccess={() =>
            setAuthState({ checked: true, authRequired: true, authenticated: true })
          }
        />
      </div>
    );
  }

  return (
    <div className="app-root">
      <Header
        syncedCount={syncedCount}
        authRequired={authState.authRequired}
        onLogout={() => void handleLogout()}
      />
      <main>
        <Outlet />
      </main>
    </div>
  );
}

const rootRoute = createRootRoute({
  component: RootLayout,
});

export const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: validateHomeSearch,
  component: HomeView,
});

export const searchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/search",
  validateSearch: validateSearchPageSearch,
  component: SearchView,
});

export const diaryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/diary",
  component: DiaryView,
});

export const detailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/media/$mediaId",
  component: function DetailRouteView() {
    const { mediaId } = detailRoute.useParams();
    const numericId = Number(mediaId);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      return <div className="empty-state" style={{ padding: "120px var(--gutter)" }}>无效的影片编号</div>;
    }
    return <DetailView mediaId={numericId} />;
  },
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  searchRoute,
  diaryRoute,
  detailRoute,
]);

export const router = createRouter({
  routeTree,
  scrollRestoration: true,
  defaultNotFoundComponent: () => <Navigate to="/" replace />,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
