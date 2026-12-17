import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { DetailView } from "./components/DetailView";
import { DiaryView } from "./components/DiaryView";
import { Header, type RouteView } from "./components/Header";
import { HomeView } from "./components/HomeView";
import { LoginView } from "./components/LoginView";
import { SearchView } from "./components/SearchView";

function parseHash(): RouteView {
  const hash = window.location.hash.replace(/^#/, "") || "/";
  if (hash === "/search") return { kind: "search" };
  if (hash === "/diary") return { kind: "diary" };
  const match = hash.match(/^\/media\/(\d+)$/);
  if (match) return { kind: "detail", id: Number(match[1]) };
  return { kind: "home" };
}

function toHash(route: RouteView): string {
  if (route.kind === "search") return "#/search";
  if (route.kind === "diary") return "#/diary";
  if (route.kind === "detail") return `#/media/${route.id}`;
  return "#/";
}

export function App() {
  const [route, setRoute] = useState<RouteView>(() => parseHash());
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
    const onHashChange = () => {
      setRoute(parseHash());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    if (!authState.authenticated) return;
    api
      .health()
      .then((h) => setSyncedCount(h.syncedCount))
      .catch(() => {});
  }, [route, authState.authenticated]);

  function navigate(next: RouteView) {
    window.location.hash = toHash(next);
  }

  function goBack() {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      navigate({ kind: "home" });
    }
  }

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
        route={route}
        syncedCount={syncedCount}
        authRequired={authState.authRequired}
        onNavigate={navigate}
        onBack={goBack}
        onLogout={() => void handleLogout()}
      />

      <main>
        {route.kind === "home" && (
          <HomeView onOpenDetail={(id) => navigate({ kind: "detail", id })} />
        )}
        {route.kind === "search" && (
          <SearchView onOpenDetail={(id) => navigate({ kind: "detail", id })} />
        )}
        {route.kind === "diary" && (
          <DiaryView onOpenDetail={(id) => navigate({ kind: "detail", id })} />
        )}
        {route.kind === "detail" && <DetailView mediaId={route.id} />}
      </main>
    </div>
  );
}
