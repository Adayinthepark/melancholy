import { useEffect, useState } from "react";
import { ArrowLeft, Bell, Copy, LogOut, Plus, UserX } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, del, post, put } from "@/lib/api";
import type { Invite, WorkspaceSnapshot } from "@shared/types";

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; ++i) view[i] = raw.charCodeAt(i);
  return view;
}

export function TeamPage({
  workspace,
  onBack,
  onRefresh,
  onLogout,
}: {
  workspace: WorkspaceSnapshot;
  onBack: () => void;
  onRefresh: () => Promise<void>;
  onLogout: () => Promise<void>;
}) {
  const isOwner = workspace.me.role === "owner";
  const [name, setName] = useState(workspace.me.name);
  const [username, setUsername] = useState(workspace.me.username);
  const [password, setPassword] = useState("");
  const [invites, setInvites] = useState<Invite[]>([]);
  const [pushBusy, setPushBusy] = useState(false);

  useEffect(() => {
    if (!isOwner) return;
    void api<{ invites: Invite[] }>("/team/invites")
      .then((r) => setInvites(r.invites))
      .catch(() => {});
  }, [isOwner]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    try {
      await put("/profile", {
        name: name.trim(),
        username: username.trim(),
        password: password || undefined,
      });
      setPassword("");
      toast.success("Profile updated.");
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    }
  }

  async function createInvite() {
    try {
      const res = await post<{ invite: Invite }>("/team/invites");
      setInvites((prev) => [res.invite, ...prev]);
      const link = `${window.location.origin}/?invite=${res.invite.code}`;
      await navigator.clipboard.writeText(link).catch(() => {});
      toast.success("Invite link created and copied.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create invite");
    }
  }

  async function enablePush() {
    if (!workspace.pushPublicKey || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      toast.error("Web Push is not configured on this server or browser.");
      return;
    }
    setPushBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        toast.error("Notification permission denied.");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(workspace.pushPublicKey),
      });
      await post("/push/subscribe", sub.toJSON());
      toast.success("Notifications enabled for Needs You alerts.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Push setup failed");
    } finally {
      setPushBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[680px] px-3 sm:px-4 pb-16 pt-3 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon-sm" aria-label="Back to list" onClick={onBack}>
            <ArrowLeft className="size-4" />
          </Button>
          <h1 className="text-[17px] font-semibold">Team & Profile</h1>
        </div>
        <Button variant="ghost" size="xs" onClick={() => void onLogout()}>
          <LogOut className="size-3.5" />
          Sign out
        </Button>
      </div>

      {/* Personal profile */}
      <section className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4 space-y-3">
        <h2 className="text-[14px] font-semibold">Your profile</h2>
        <form onSubmit={saveProfile} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-[12px] text-[var(--ink-muted)]">Display name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} className="h-8 text-[13px]" />
          </div>
          <div className="space-y-1">
            <label className="text-[12px] text-[var(--ink-muted)]">Username</label>
            <Input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="h-8 text-[13px] font-mono"
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <label className="text-[12px] text-[var(--ink-muted)]">
              New password (leave blank to keep current)
            </label>
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-8 text-[13px]"
            />
          </div>
          <div className="sm:col-span-2 flex items-center justify-between">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={pushBusy || !workspace.pushPublicKey}
              onClick={() => void enablePush()}
            >
              <Bell className="size-3.5" />
              {workspace.pushPublicKey ? "Enable push alerts" : "Push keys not set"}
            </Button>
            <Button type="submit" size="xs">
              Save profile
            </Button>
          </div>
        </form>
      </section>

      {/* Organization members */}
      <section className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[14px] font-semibold">Members ({workspace.members.length})</h2>
          {isOwner && (
            <Button size="xs" variant="outline" onClick={() => void createInvite()}>
              <Plus className="size-3.5" />
              New invite link
            </Button>
          )}
        </div>

        <div className="divide-y divide-[var(--rule)] border border-[var(--rule)] rounded-xl overflow-hidden">
          {workspace.members.map((m) => (
            <div key={m.id} className="flex items-center justify-between px-3 py-2.5 text-[13px]">
              <div>
                <span className="font-medium">{m.name}</span>{" "}
                <span className="font-mono text-[12px] text-[var(--ink-muted)]">@{m.username}</span>
                <span className="ml-2 text-[11px] uppercase tracking-wider text-[var(--ink-faint)]">
                  {m.role}
                  {!m.active ? " · inactive" : ""}
                </span>
              </div>
              {isOwner && m.role !== "owner" && m.active && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Deactivate ${m.name}`}
                  onClick={() => void del(`/team/members/${m.id}`).then(() => onRefresh())}
                >
                  <UserX className="size-3.5" />
                </Button>
              )}
            </div>
          ))}
        </div>

        {isOwner && invites.filter((i) => !i.usedAt && i.expiresAt > Date.now()).length > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="text-[12px] text-[var(--ink-muted)]">Active invites</div>
            {invites
              .filter((i) => !i.usedAt && i.expiresAt > Date.now())
              .map((inv) => {
                const link = `${window.location.origin}/?invite=${inv.code}`;
                return (
                  <div
                    key={inv.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--rule)] px-2.5 py-1.5 text-[12px] font-mono"
                  >
                    <span className="truncate">{link}</span>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label="Copy invite link"
                      onClick={() => {
                        void navigator.clipboard.writeText(link);
                        toast.success("Copied invite link.");
                      }}
                    >
                      <Copy className="size-3" />
                    </Button>
                  </div>
                );
              })}
          </div>
        )}
      </section>
    </div>
  );
}
