import { useState } from "react";
import { toast } from "sonner";
import { Mark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { post } from "@/lib/api";

export function LoginPage({
  onSignedIn,
}: {
  onSignedIn: () => Promise<void>;
}) {
  const initialInvite =
    new URLSearchParams(location.search).get("invite") || "";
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
    <main className="flex min-h-full items-center justify-center p-4 sm:p-6">
      <Card className="w-full max-w-[380px] shadow-xs">
        <CardHeader className="gap-1.5">
          <div className="mb-1 w-[76px]">
            <Mark />
          </div>
          <CardTitle className="text-lg font-semibold tracking-tight">
            melancholy
          </CardTitle>
          <CardDescription>Sign in to your workspace.</CardDescription>
        </CardHeader>

        <CardContent>
          <Tabs
            value={mode}
            onValueChange={(v) => setMode(v as "key" | "password" | "invite")}
            className="gap-4"
          >
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="key">Workspace key</TabsTrigger>
              <TabsTrigger value="password">Password</TabsTrigger>
              <TabsTrigger value="invite">Invite</TabsTrigger>
            </TabsList>

            <form onSubmit={submit} className="flex flex-col gap-4">
              <TabsContent value="key">
                <FieldGroup className="gap-3">
                  <Field>
                    <FieldLabel htmlFor="workspace-key">
                      Workspace key
                    </FieldLabel>
                    <Input
                      id="workspace-key"
                      type="password"
                      autoComplete="current-password"
                      placeholder="WORKSPACE_KEY from .env"
                      value={key}
                      onChange={(e) => setKey(e.target.value)}
                      required={mode === "key"}
                    />
                  </Field>
                </FieldGroup>
              </TabsContent>

              <TabsContent value="password">
                <FieldGroup className="gap-3">
                  <Field>
                    <FieldLabel htmlFor="login-username">Username</FieldLabel>
                    <Input
                      id="login-username"
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required={mode === "password"}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="login-password">Password</FieldLabel>
                    <Input
                      id="login-password"
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required={mode === "password"}
                    />
                  </Field>
                </FieldGroup>
              </TabsContent>

              <TabsContent value="invite">
                <FieldGroup className="gap-3">
                  <Field>
                    <FieldLabel htmlFor="invite-code">Invite code</FieldLabel>
                    <Input
                      id="invite-code"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      required={mode === "invite"}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="invite-name">Display name</FieldLabel>
                    <Input
                      id="invite-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required={mode === "invite"}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="invite-username">Username</FieldLabel>
                    <Input
                      id="invite-username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required={mode === "invite"}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="invite-password">
                      Password (8+ chars)
                    </FieldLabel>
                    <Input
                      id="invite-password"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required={mode === "invite"}
                    />
                  </Field>
                </FieldGroup>
              </TabsContent>

              <Button type="submit" className="w-full" disabled={busy}>
                {busy
                  ? "Signing in…"
                  : mode === "invite"
                    ? "Join workspace"
                    : "Sign in"}
              </Button>
            </form>
          </Tabs>
        </CardContent>
      </Card>
    </main>
  );
}
