import { useState } from "react";
import { toast } from "sonner";
import { Mark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { post } from "@/lib/api";

export function LoginPage({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const initialInvite = new URLSearchParams(location.search).get("invite") || "";
  const [mode, setMode] = useState<"key" | "password" | "invite">(
    initialInvite ? "invite" : "key",
  );
  const [key, setKey] = useState("");
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState(initialInvite);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (mode === "key") {
        await post("/auth/login", { key });
      } else if (mode === "password") {
        await post("/auth/login", { username, password });
      } else {
        await post("/auth/redeem", { code, username, name, password });
        history.replaceState(null, "", "/");
      }
      await onSignedIn();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-full flex items-center justify-center p-6">
      <div className="w-full max-w-[360px] rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-6 shadow-xs">
        <div className="flex flex-col items-start gap-2 mb-6">
          <div className="w-[82px]">
            <Mark />
          </div>
          <h1 className="text-[18px] font-semibold tracking-tight">melancholy</h1>
          <p className="text-[13px] text-[var(--ink-muted)]">
            Sign in to your workspace.
          </p>
        </div>

        <div className="flex gap-1 mb-4 rounded-lg bg-[var(--canvas)] p-1 text-[12px]">
          {(
            [
              ["key", "Workspace key"],
              ["password", "Password"],
              ["invite", "Invite"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={`flex-1 rounded-md py-1.5 font-medium transition-colors cursor-pointer ${
                mode === id
                  ? "bg-[var(--surface)] text-[var(--ink)] shadow-2xs"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="space-y-3">
          {mode === "key" && (
            <div className="space-y-1.5">
              <label htmlFor="workspace-key" className="text-[12px] text-[var(--ink-muted)]">
                Workspace key
              </label>
              <Input
                id="workspace-key"
                type="password"
                autoComplete="current-password"
                placeholder="WORKSPACE_KEY from .env"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                required
              />
            </div>
          )}

          {mode === "password" && (
            <>
              <div className="space-y-1.5">
                <label htmlFor="login-username" className="text-[12px] text-[var(--ink-muted)]">
                  Username
                </label>
                <Input
                  id="login-username"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="login-password" className="text-[12px] text-[var(--ink-muted)]">
                  Password
                </label>
                <Input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
            </>
          )}

          {mode === "invite" && (
            <>
              <div className="space-y-1.5">
                <label htmlFor="invite-code" className="text-[12px] text-[var(--ink-muted)]">
                  Invite code
                </label>
                <Input
                  id="invite-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="invite-name" className="text-[12px] text-[var(--ink-muted)]">
                  Display name
                </label>
                <Input
                  id="invite-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="invite-username" className="text-[12px] text-[var(--ink-muted)]">
                  Username
                </label>
                <Input
                  id="invite-username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="invite-password" className="text-[12px] text-[var(--ink-muted)]">
                  Password (8+ chars)
                </label>
                <Input
                  id="invite-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
            </>
          )}

          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "Signing in…" : mode === "invite" ? "Join workspace" : "Sign in"}
          </Button>
        </form>
      </div>
    </main>
  );
}
