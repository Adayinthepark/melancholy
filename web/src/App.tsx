import { useCallback, useEffect, useState } from "react";
import { Moon, Sun, Users, Zap } from "lucide-react";
import { Mark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { ApiError, api, post } from "@/lib/api";
import { LoginPage } from "@/pages/LoginPage";
import { ListPage } from "@/pages/ListPage";
import { ProjectPage } from "@/pages/ProjectPage";
import { ResourcesPage } from "@/pages/ResourcesPage";
import { TeamPage } from "@/pages/TeamPage";
import type { WorkspaceSnapshot } from "@shared/types";

type Route =
  | { view: "list" }
  | { view: "project"; id: string }
  | { view: "resources" }
  | { view: "team" };

function parseRoute(pathname: string): Route {
  if (pathname === "/resources") return { view: "resources" };
  if (pathname === "/team") return { view: "team" };
  const match = pathname.match(/^\/p\/([^/]+)$/);
  if (match) return { view: "project", id: decodeURIComponent(match[1]) };
  return { view: "list" };
}

export function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.pathname));
  const [scope, setScope] = useState<"all" | "mine" | "org">("all");
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [projectRevision, setProjectRevision] = useState(0);
  const [dark, setDark] = useState(() => {
    if (typeof window === "undefined") return false;
    const saved = localStorage.getItem("melancholy-theme");
    return saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("melancholy-theme", dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(parseRoute(location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((path: string) => {
    if (location.pathname !== path) {
      history.pushState(null, "", path);
    }
    setRoute(parseRoute(path));
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await api<WorkspaceSnapshot>(`/workspace?scope=${scope}`);
      setWorkspace(data);
      setSignedIn(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setSignedIn(false);
        setWorkspace(null);
      }
    }
  }, [scope]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Live SSE updates from Rivet Actors
  useEffect(() => {
    if (!signedIn) return;
    const es = new EventSource("/api/events");
    es.addEventListener("update", (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as {
          topic?: string;
          projectId?: string;
        };
        void refresh();
        if (payload.topic === "project") {
          setProjectRevision((r) => r + 1);
        }
      } catch {
        void refresh();
      }
    });
    return () => es.close();
  }, [signedIn, refresh]);

  async function logout() {
    await post("/auth/logout").catch(() => {});
    setSignedIn(false);
    setWorkspace(null);
    navigate("/");
  }

  if (signedIn === null) {
    return (
      <div className="min-h-full flex items-center justify-center text-[13px] text-[var(--ink-muted)]">
        Loading…
      </div>
    );
  }

  if (!signedIn || !workspace) {
    return (
      <>
        <LoginPage onSignedIn={refresh} />
        <Toaster />
      </>
    );
  }

  const { resources } = workspace;

  return (
    <div className="min-h-full flex flex-col">
      {/* Ultra-minimal 52px Top Bar */}
      <header className="sticky top-0 z-20 h-[52px] border-b border-[var(--rule)] bg-[var(--canvas)]/90 backdrop-blur-sm">
        <div className="mx-auto flex h-full w-full max-w-[740px] items-center justify-between px-3 sm:px-4">
          <button
            type="button"
            onClick={() => navigate("/")}
            className="flex items-center gap-2 cursor-pointer"
          >
            <span className="w-[54px] inline-block">
              <Mark />
            </span>
            <span className="text-[14px] font-semibold tracking-tight">
              {workspace.settings.name}
            </span>
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => navigate("/resources")}
              aria-label="Open AI resources"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] transition-colors cursor-pointer ${
                route.view === "resources"
                  ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--accent-fg)]"
                  : "border-[var(--rule)] bg-[var(--surface)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              <Zap className="size-3" />
              <span className="font-mono">
                {resources.onlineMachines}/{resources.machines.length || 0}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{resources.budgetPercent}%</span>
            </button>

            <Button
              variant={route.view === "team" ? "secondary" : "ghost"}
              size="icon-sm"
              aria-label="Team and profile"
              onClick={() => navigate("/team")}
            >
              <Users className="size-4" />
            </Button>

            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
              onClick={() => setDark((d) => !d)}
            >
              {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {route.view === "list" && (
          <ListPage
            workspace={workspace}
            scope={scope}
            onScopeChange={setScope}
            onOpenProject={(id) => navigate(`/p/${id}`)}
            onRefresh={refresh}
          />
        )}
        {route.view === "project" && (
          <ProjectPage
            projectId={route.id}
            revision={projectRevision}
            onBack={() => navigate("/")}
            onWorkspaceRefresh={refresh}
          />
        )}
        {route.view === "resources" && (
          <ResourcesPage
            workspace={workspace}
            onBack={() => navigate("/")}
            onRefresh={refresh}
          />
        )}
        {route.view === "team" && (
          <TeamPage
            workspace={workspace}
            onBack={() => navigate("/")}
            onRefresh={refresh}
            onLogout={logout}
          />
        )}
      </main>
      <Toaster />
    </div>
  );
}
