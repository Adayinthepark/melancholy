import { useCallback, useEffect, useState } from "react";
import { Moon, Sun, Users, Zap } from "lucide-react";
import { Mark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Toaster } from "@/components/ui/sonner";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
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
    return saved
      ? saved === "dark"
      : window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("melancholy-theme", dark ? "dark" : "light");
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute("content", dark ? "#171717" : "#f4f4f4");
    }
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

  const theme = dark ? "dark" : "light";

  if (signedIn === null) {
    return (
      <div className="flex min-h-full items-center justify-center p-6">
        <div className="flex w-full max-w-[360px] flex-col gap-3">
          <Skeleton className="h-6 w-28" />
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  if (!signedIn || !workspace) {
    return (
      <TooltipProvider>
        <LoginPage onSignedIn={refresh} />
        <Toaster theme={theme} />
      </TooltipProvider>
    );
  }

  const { resources } = workspace;

  return (
    <TooltipProvider>
      <div className="flex min-h-full flex-col">
        {/* Ultra-minimal 52px Top Bar */}
        <header className="sticky top-0 z-20 h-[52px] border-b bg-canvas/90 backdrop-blur-sm">
          <div className="mx-auto flex h-full w-full max-w-[740px] items-center justify-between px-3 sm:px-4">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => navigate("/")}
              className="h-8 gap-2 px-1.5 font-semibold tracking-tight hover:bg-transparent"
            >
              <span className="inline-flex w-[48px] shrink-0 items-center">
                <Mark className="size-auto w-full" />
              </span>
              <span className="text-sm font-semibold tracking-tight">
                {workspace.settings.name}
              </span>
            </Button>

            <div className="flex items-center gap-1.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant={route.view === "resources" ? "default" : "outline"}
                    size="sm"
                    onClick={() => navigate("/resources")}
                    aria-label="Open AI resources"
                    className="h-7 rounded-full px-2.5 text-xs"
                  >
                    <Zap data-icon="inline-start" className="size-3" />
                    <span className="font-mono">
                      {resources.onlineMachines}/{resources.machines.length || 0}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">
                      {resources.usedDailyTokens >= 1_000_000
                        ? `${(resources.usedDailyTokens / 1_000_000).toFixed(1)}M`
                        : resources.usedDailyTokens >= 1_000
                          ? `${(resources.usedDailyTokens / 1_000).toFixed(1)}k`
                          : resources.usedDailyTokens}{" "}
                      tok
                    </span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>AI Resources &amp; Auto-Drive</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant={route.view === "team" ? "secondary" : "ghost"}
                    size="icon-sm"
                    aria-label="Team and profile"
                    onClick={() => navigate("/team")}
                  >
                    <Users className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Team &amp; Profile</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={
                      dark ? "Switch to light mode" : "Switch to dark mode"
                    }
                    onClick={() => setDark((d) => !d)}
                  >
                    {dark ? (
                      <Sun className="size-4" />
                    ) : (
                      <Moon className="size-4" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {dark ? "Light mode" : "Dark mode"}
                </TooltipContent>
              </Tooltip>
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
        <Toaster theme={theme} />
      </div>
    </TooltipProvider>
  );
}
