import { Fragment, useEffect, useState } from "react";
import { ArrowLeft, Bell, Copy, LogOut, Plus, UserX } from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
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

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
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
      toast.error(
        err instanceof Error ? err.message : "Failed to create invite",
      );
    }
  }

  async function enablePush() {
    if (
      !workspace.pushPublicKey ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in window)
    ) {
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

  const activeInvites = invites.filter(
    (i) => !i.usedAt && i.expiresAt > Date.now(),
  );

  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-col gap-5 px-3 pt-4 pb-16 sm:px-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Back to list"
            onClick={onBack}
          >
            <ArrowLeft className="size-4" />
          </Button>
          <h1 className="text-base font-semibold tracking-tight">
            Team &amp; Profile
          </h1>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void onLogout()}>
          <LogOut data-icon="inline-start" className="size-3.5" />
          Sign out
        </Button>
      </div>

      {/* Personal profile */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold">Your profile</CardTitle>
          <CardDescription>
            Display name, username, password, and browser notifications.
          </CardDescription>
        </CardHeader>
        <form onSubmit={saveProfile} className="flex flex-col gap-4">
          <CardContent>
            <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="profile-name">Display name</FieldLabel>
                <Input
                  id="profile-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="profile-username">Username</FieldLabel>
                <Input
                  id="profile-username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="profile-password">
                  New password (leave blank to keep current)
                </FieldLabel>
                <Input
                  id="profile-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
            </FieldGroup>
          </CardContent>
          <CardFooter className="justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pushBusy || !workspace.pushPublicKey}
              onClick={() => void enablePush()}
            >
              <Bell data-icon="inline-start" className="size-3.5" />
              {workspace.pushPublicKey
                ? "Enable push alerts"
                : "Push keys not set"}
            </Button>
            <Button type="submit" size="sm">
              Save profile
            </Button>
          </CardFooter>
        </form>
      </Card>

      {/* Organization members */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold">
            Members ({workspace.members.length})
          </CardTitle>
          <CardDescription>
            Members with access to org-shared projects and resources.
          </CardDescription>
          {isOwner && (
            <CardAction>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void createInvite()}
              >
                <Plus data-icon="inline-start" className="size-3.5" />
                New invite link
              </Button>
            </CardAction>
          )}
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          <div className="overflow-hidden rounded-lg border">
            {workspace.members.map((m, idx) => (
              <Fragment key={m.id}>
                {idx > 0 && <Separator />}
                <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Avatar size="sm">
                      <AvatarFallback>{getInitials(m.name)}</AvatarFallback>
                    </Avatar>
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="truncate text-sm font-medium">
                        {m.name}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        @{m.username}
                      </span>
                      <Badge
                        variant={m.role === "owner" ? "secondary" : "outline"}
                        className="text-[10px] uppercase tracking-wider"
                      >
                        {m.role}
                      </Badge>
                      {!m.active && (
                        <Badge variant="destructive" className="text-[10px]">
                          inactive
                        </Badge>
                      )}
                    </div>
                  </div>
                  {isOwner && m.role !== "owner" && m.active && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Deactivate ${m.name}`}
                          onClick={() =>
                            void del(`/team/members/${m.id}`).then(() =>
                              onRefresh(),
                            )
                          }
                        >
                          <UserX className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Deactivate member</TooltipContent>
                    </Tooltip>
                  )}
                </div>
              </Fragment>
            ))}
          </div>

          {isOwner && activeInvites.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="text-xs font-medium text-muted-foreground">
                Active invites
              </div>
              <div className="flex flex-col gap-1.5">
                {activeInvites.map((inv) => {
                  const link = `${window.location.origin}/?invite=${inv.code}`;
                  return (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between gap-2 rounded-lg border bg-muted/40 px-2.5 py-1.5 font-mono text-xs"
                    >
                      <span className="truncate">{link}</span>
                      <Tooltip>
                        <TooltipTrigger asChild>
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
                        </TooltipTrigger>
                        <TooltipContent>Copy invite link</TooltipContent>
                      </Tooltip>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
