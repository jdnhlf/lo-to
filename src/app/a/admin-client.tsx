"use client";

import {
  startAuthentication,
  startRegistration,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { gameHttpUrl } from "@/lib/game-url";

const ADMIN_SESSION_KEY = "loto:admin-session";
const DEFAULT_LABEL = "Admin passkey";
const MAX_LABEL_LENGTH = 40;

const NETWORK_MESSAGE =
  "Could not reach the server. Check your connection and try again.";
const EXPIRED_MESSAGE =
  "Your admin session expired. Sign in again with your passkey.";
const UNEXPECTED_MESSAGE =
  "The server returned an unexpected response. Try again.";
const NO_PASSKEY_MESSAGE =
  "No passkey is registered yet. Open the First time or lost passkey section below to create one.";

const adminSessionListeners = new Set<() => void>();
const subscribeToNothing = () => () => {};
const getHydrated = () => true;
const getServerHydrated = () => false;
const getServerAdminSession = () => null;

let adminSessionToken: string | null = null;
let adminSessionLoaded = false;

function getAdminSessionSnapshot(): string | null {
  if (!adminSessionLoaded) {
    adminSessionToken = readStoredSession();
    adminSessionLoaded = true;
  }
  return adminSessionToken;
}

function subscribeToAdminSession(listener: () => void): () => void {
  adminSessionListeners.add(listener);

  const handleStorage = (event: StorageEvent) => {
    if (event.key !== ADMIN_SESSION_KEY) return;
    adminSessionToken = readStoredSession();
    adminSessionLoaded = true;
    listener();
  };

  window.addEventListener("storage", handleStorage);
  return () => {
    adminSessionListeners.delete(listener);
    window.removeEventListener("storage", handleStorage);
  };
}

function setAdminSession(token: string | null): void {
  adminSessionToken = token;
  adminSessionLoaded = true;
  if (token) writeStoredSession(token);
  else clearStoredSession();
  for (const listener of adminSessionListeners) listener();
}

type CredentialStatus = "unused" | "used" | "revoked";

type Credential = {
  id: string;
  status: CredentialStatus;
  issuedAt: number;
  usedAt: number | null;
  revokedAt: number | null;
};

type IssuedCredential = {
  id: string;
  token: string;
  link: string;
};

type ApiResult =
  | { kind: "network" }
  | {
      kind: "response";
      status: number;
      ok: boolean;
      body: unknown;
      retryAfter: string | null;
    };

type Challenge = {
  options: Record<string, unknown>;
  challengeToken: string;
};

type AdminAction = "login" | "register" | "list" | "issue" | "revoke";

const STATUS_LABEL: Record<CredentialStatus, string> = {
  unused: "Unused",
  used: "Used",
  revoked: "Revoked",
};

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export function AdminClient() {
  const hydrated = useSyncExternalStore(
    subscribeToNothing,
    getHydrated,
    getServerHydrated,
  );
  const sessionToken = useSyncExternalStore(
    subscribeToAdminSession,
    getAdminSessionSnapshot,
    getServerAdminSession,
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [copied, setCopied] = useState<"token" | "link" | null>(null);
  const [adminTokenInput, setAdminTokenInput] = useState("");
  const [labelInput, setLabelInput] = useState(DEFAULT_LABEL);
  const [credentials, setCredentials] = useState<Credential[] | null>(null);
  const [listVersion, setListVersion] = useState(0);
  const [issued, setIssued] = useState<IssuedCredential | null>(null);

  const endSession = useCallback((message: string | null) => {
    setAdminSession(null);
    setCredentials(null);
    setIssued(null);
    setCopied(null);
    setPending(null);
    setError(message);
  }, []);

  useEffect(() => {
    if (!sessionToken) return;

    let active = true;

    postJson("/admin/credentials", { action: "list" }, sessionToken).then(
      (result) => {
        if (!active) return;

        if (result.kind === "network") {
          setError(NETWORK_MESSAGE);
          return;
        }
        if (result.status === 401) {
          endSession(EXPIRED_MESSAGE);
          return;
        }
        if (!result.ok) {
          setError(httpErrorMessage(result, "list"));
          return;
        }

        const list = readCredentials(result.body);
        if (!list) {
          setError(UNEXPECTED_MESSAGE);
          return;
        }
        setCredentials(list);
      },
    );

    return () => {
      active = false;
    };
  }, [sessionToken, listVersion, endSession]);

  function acceptSession(token: string) {
    setAdminSession(token);
    setError(null);
    setIssued(null);
    setCopied(null);
  }

  async function handleSignIn() {
    if (pending) return;

    setError(null);
    setPending("sign-in");

    try {
      const options = await postJson("/admin/passkey/login/options", {});
      if (options.kind === "network") {
        setError(NETWORK_MESSAGE);
        return;
      }
      if (options.status === 409) {
        setError(NO_PASSKEY_MESSAGE);
        return;
      }
      if (!options.ok) {
        setError(httpErrorMessage(options, "login"));
        return;
      }

      const challenge = readChallenge(options.body);
      if (!challenge) {
        setError(UNEXPECTED_MESSAGE);
        return;
      }

      let response: AuthenticationResponseJSON;
      try {
        response = await startAuthentication({
          optionsJSON:
            challenge.options as unknown as PublicKeyCredentialRequestOptionsJSON,
        });
      } catch (ceremonyError) {
        setError(ceremonyErrorMessage(ceremonyError));
        return;
      }

      const verified = await postJson("/admin/passkey/login/verify", {
        response,
        challengeToken: challenge.challengeToken,
      });
      if (verified.kind === "network") {
        setError(NETWORK_MESSAGE);
        return;
      }
      if (!verified.ok) {
        setError(httpErrorMessage(verified, "login"));
        return;
      }

      const token = readToken(verified.body);
      if (!token) {
        setError(UNEXPECTED_MESSAGE);
        return;
      }
      acceptSession(token);
    } finally {
      setPending(null);
    }
  }

  async function handleRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const adminToken = adminTokenInput.trim();
    const label = labelInput.trim() || DEFAULT_LABEL;

    setError(null);

    if (!adminToken) {
      setError("Enter the admin token to create a passkey.");
      return;
    }
    if (label.length > MAX_LABEL_LENGTH) {
      setError("The passkey label must be 40 characters or fewer.");
      return;
    }

    setPending("register");

    try {
      const options = await postJson(
        "/admin/passkey/register/options",
        { label },
        adminToken,
      );
      if (options.kind === "network") {
        setError(NETWORK_MESSAGE);
        return;
      }
      if (!options.ok) {
        setError(httpErrorMessage(options, "register"));
        return;
      }

      const challenge = readChallenge(options.body);
      if (!challenge) {
        setError(UNEXPECTED_MESSAGE);
        return;
      }

      let response: RegistrationResponseJSON;
      try {
        response = await startRegistration({
          optionsJSON:
            challenge.options as unknown as PublicKeyCredentialCreationOptionsJSON,
        });
      } catch (ceremonyError) {
        setError(ceremonyErrorMessage(ceremonyError));
        return;
      }

      const verified = await postJson(
        "/admin/passkey/register/verify",
        {
          response,
          challengeToken: challenge.challengeToken,
          label,
        },
        adminToken,
      );
      if (verified.kind === "network") {
        setError(NETWORK_MESSAGE);
        return;
      }
      if (!verified.ok) {
        setError(httpErrorMessage(verified, "register"));
        return;
      }

      const token = readToken(verified.body);
      if (!token) {
        setError(UNEXPECTED_MESSAGE);
        return;
      }

      setAdminTokenInput("");
      acceptSession(token);
    } finally {
      setPending(null);
    }
  }

  async function handleIssue() {
    if (pending || !sessionToken) return;

    setError(null);
    setCopied(null);
    setPending("issue");

    try {
      const result = await postJson(
        "/admin/credentials",
        { action: "issue" },
        sessionToken,
      );
      if (result.kind === "network") {
        setError(NETWORK_MESSAGE);
        return;
      }
      if (result.status === 401) {
        endSession(EXPIRED_MESSAGE);
        return;
      }
      if (!result.ok) {
        setError(httpErrorMessage(result, "issue"));
        return;
      }

      const token = readToken(result.body);
      if (!token) {
        setError(UNEXPECTED_MESSAGE);
        return;
      }

      const id = readIssuedId(result.body);
      if (!id) {
        setError(UNEXPECTED_MESSAGE);
        return;
      }

      setIssued({
        id,
        token,
        link: `${window.location.origin}/h/${token}`,
      });
      setListVersion((version) => version + 1);
    } finally {
      setPending(null);
    }
  }

  async function handleRevoke(id: string) {
    if (pending || !sessionToken) return;

    setError(null);
    setCopied(null);
    setPending(`revoke:${id}`);

    try {
      const result = await postJson(
        "/admin/credentials",
        { action: "revoke", id },
        sessionToken,
      );
      if (result.kind === "network") {
        setError(NETWORK_MESSAGE);
        return;
      }
      if (result.status === 401) {
        endSession(EXPIRED_MESSAGE);
        return;
      }
      if (result.status === 409) {
        setError(
          "That credential is already used or revoked, so it was not changed.",
        );
        setListVersion((version) => version + 1);
        return;
      }
      if (!result.ok) {
        setError(httpErrorMessage(result, "revoke"));
        return;
      }

      setListVersion((version) => version + 1);
    } finally {
      setPending(null);
    }
  }

  function handleSignOut() {
    endSession(null);
  }

  async function copyValue(value: string, target: "token" | "link") {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(target);
    } catch {
      setError("Could not copy automatically. Select the text and copy it.");
    }
  }

  const summary = useMemo(
    () => (credentials ? summarise(credentials) : ""),
    [credentials],
  );

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6 sm:py-12">
      {!hydrated ? (
        <p className="text-muted-foreground text-sm">Loading...</p>
      ) : sessionToken ? (
        <>
          <header className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-col gap-2">
              <h1 className="text-3xl font-semibold tracking-tight">
                Admin credentials
              </h1>
              <p className="text-foreground/75 text-sm">
                The passkey session lasts 30 minutes. Sign out when you are
                done.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={handleSignOut}
              disabled={pending !== null}
            >
              Sign out
            </Button>
          </header>

          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          <Card className="festive-card gap-4">
            <CardHeader>
              <CardTitle>Create credential</CardTitle>
              <CardDescription>
                Each credential starts one host session. The token is shown once
                after it is created.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                type="button"
                className="festive-cta h-auto rounded-lg px-5 py-3 text-base font-medium"
                onClick={handleIssue}
                disabled={pending !== null}
              >
                {pending === "issue" ? "Creating..." : "Create credential"}
              </Button>
            </CardContent>
          </Card>

          {issued ? (
            <Card
              className="festive-card gap-4"
              data-testid="issued-credential"
              data-credential-id={issued.id}
            >
              <CardHeader>
                <CardTitle>New credential token</CardTitle>
                <CardDescription>
                  Copy the token and the host link now. The token is shown once
                  and cannot be recovered later.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <p className="text-sm font-medium">Token</p>
                  <code
                    data-testid="issued-token"
                    className="bg-muted block rounded-md p-3 font-mono text-sm break-all"
                  >
                    {issued.token}
                  </code>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => copyValue(issued.token, "token")}
                    >
                      Copy token
                    </Button>
                  </div>
                </div>

                <Separator />

                <div className="flex flex-col gap-2">
                  <p className="text-sm font-medium">Host link</p>
                  <a
                    data-testid="issued-host-link"
                    href={issued.link}
                    className="text-sm break-all underline"
                  >
                    {issued.link}
                  </a>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => copyValue(issued.link, "link")}
                    >
                      Copy host link
                    </Button>
                  </div>
                </div>

                <p className="text-destructive text-sm font-medium">
                  This is the only time the token is shown. Store it somewhere
                  safe.
                </p>

                {copied ? (
                  <p role="status" className="text-sm">
                    {copied === "token" ? "Token" : "Host link"} copied to the
                    clipboard.
                  </p>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          <section
            aria-labelledby="credential-list-heading"
            className="flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2
                id="credential-list-heading"
                className="text-xl font-semibold"
              >
                Host credentials
              </h2>
              {credentials ? (
                <p className="text-muted-foreground text-sm">{summary}</p>
              ) : null}
            </div>

            {credentials === null && !error ? (
              <p role="status" className="text-muted-foreground text-sm">
                Loading credentials...
              </p>
            ) : null}

            {credentials && credentials.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                No credentials yet. Create one to start a host session.
              </p>
            ) : null}

            {credentials && credentials.length > 0 ? (
              <ul className="flex flex-col gap-3">
                {credentials.map((credential) => (
                  <li
                    key={credential.id}
                    data-testid="credential-row"
                    data-credential-id={credential.id}
                    className="border-border bg-card flex flex-wrap items-start justify-between gap-3 rounded-lg border p-4"
                  >
                    <div className="flex flex-col gap-1 text-sm">
                      <Badge variant={statusVariant(credential.status)}>
                        {STATUS_LABEL[credential.status]}
                      </Badge>
                      <p>Issued {formatDate(credential.issuedAt)}</p>
                      {credential.usedAt !== null ? (
                        <p>Used {formatDate(credential.usedAt)}</p>
                      ) : null}
                      {credential.revokedAt !== null ? (
                        <p>Revoked {formatDate(credential.revokedAt)}</p>
                      ) : null}
                    </div>

                    {credential.status === "unused" ? (
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={() => handleRevoke(credential.id)}
                        disabled={pending !== null}
                      >
                        Revoke
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </>
      ) : (
        <>
          <header className="flex flex-col gap-2">
            <h1 className="text-3xl font-semibold tracking-tight">
              Admin credentials
            </h1>
            <p className="text-foreground/75">
              Host credentials are created here. A passkey protects this screen.
            </p>
          </header>

          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          <Tabs defaultValue="sign-in" className="gap-4">
            <TabsList variant="line">
              <TabsTrigger value="sign-in">Sign in</TabsTrigger>
              <TabsTrigger value="setup">
                First time or lost passkey
              </TabsTrigger>
            </TabsList>

            <TabsContent value="sign-in">
              <Card className="festive-card gap-4">
                <CardHeader>
                  <CardTitle>Sign in with a passkey</CardTitle>
                  <CardDescription>
                    Use a passkey registered for this admin screen.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Button
                    type="button"
                    className="festive-cta h-auto rounded-lg px-5 py-3 text-base font-medium"
                    onClick={handleSignIn}
                    disabled={pending !== null}
                  >
                    {pending === "sign-in"
                      ? "Waiting for passkey..."
                      : "Sign in with passkey"}
                  </Button>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="setup">
              <Card>
                <CardHeader>
                  <CardTitle>Create a passkey</CardTitle>
                  <CardDescription>
                    Use the admin token once to register a passkey for this
                    device. The token is not stored.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form
                    onSubmit={handleRegister}
                    className="flex flex-col gap-4"
                  >
                    <div className="flex flex-col gap-2">
                      <Label htmlFor="admin-token">Admin token</Label>
                      <Input
                        id="admin-token"
                        name="admin-token"
                        type="password"
                        autoComplete="off"
                        value={adminTokenInput}
                        onChange={(event) =>
                          setAdminTokenInput(event.target.value)
                        }
                      />
                    </div>

                    <div className="flex flex-col gap-2">
                      <Label htmlFor="passkey-label">Passkey label</Label>
                      <Input
                        id="passkey-label"
                        name="passkey-label"
                        maxLength={MAX_LABEL_LENGTH}
                        value={labelInput}
                        onChange={(event) => setLabelInput(event.target.value)}
                      />
                      <p className="text-muted-foreground text-xs">
                        Up to 40 characters.
                      </p>
                    </div>

                    <Button
                      type="submit"
                      className="festive-cta h-auto rounded-lg px-5 py-3 text-base font-medium"
                      disabled={pending !== null}
                    >
                      {pending === "register"
                        ? "Creating passkey..."
                        : "Create passkey and sign in"}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </>
      )}
    </main>
  );
}

async function postJson(
  path: string,
  body: unknown,
  token?: string,
): Promise<ApiResult> {
  let response: Response;
  try {
    response = await fetch(`${gameHttpUrl()}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  } catch {
    return { kind: "network" };
  }

  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }

  return {
    kind: "response",
    status: response.status,
    ok: response.ok,
    body: parsed,
    retryAfter: response.headers.get("Retry-After"),
  };
}

function readChallenge(body: unknown): Challenge | null {
  if (!isRecord(body)) return null;
  if (!isRecord(body.options)) return null;
  if (typeof body.challengeToken !== "string" || !body.challengeToken) {
    return null;
  }
  return { options: body.options, challengeToken: body.challengeToken };
}

function readToken(body: unknown): string | null {
  if (!isRecord(body)) return null;
  return typeof body.token === "string" && body.token ? body.token : null;
}

function readIssuedId(body: unknown): string | null {
  if (!isRecord(body) || !isRecord(body.credential)) return null;
  return typeof body.credential.id === "string" && body.credential.id
    ? body.credential.id
    : null;
}

function readCredentials(body: unknown): Credential[] | null {
  if (!isRecord(body) || !Array.isArray(body.credentials)) return null;

  const credentials: Credential[] = [];
  for (const value of body.credentials) {
    if (!isRecord(value)) return null;
    if (typeof value.id !== "string" || !value.id) return null;
    if (
      value.status !== "unused" &&
      value.status !== "used" &&
      value.status !== "revoked"
    ) {
      return null;
    }
    if (typeof value.issuedAt !== "number") return null;

    credentials.push({
      id: value.id,
      status: value.status,
      issuedAt: value.issuedAt,
      usedAt: typeof value.usedAt === "number" ? value.usedAt : null,
      revokedAt: typeof value.revokedAt === "number" ? value.revokedAt : null,
    });
  }
  return credentials;
}

function httpErrorMessage(
  result: Extract<ApiResult, { kind: "response" }>,
  action: AdminAction,
): string {
  const serverError = readErrorCode(result.body);

  if (result.status === 401) {
    return action === "register"
      ? "That admin token was not accepted."
      : "Your admin session is no longer valid. Sign in again with your passkey.";
  }
  if (result.status === 429) {
    const seconds = Number.parseInt(result.retryAfter ?? "", 10);
    return Number.isFinite(seconds) && seconds > 0
      ? `Too many attempts. Try again in ${seconds} seconds.`
      : "Too many attempts. Try again in a minute.";
  }
  if (result.status === 500 && serverError === "server-misconfigured") {
    return "The server is not configured for passkeys. Ask the operator to set ADMIN_ORIGIN and TOKEN_SECRET.";
  }
  if (result.status === 409 && serverError === "no-passkeys") {
    return NO_PASSKEY_MESSAGE;
  }
  if (result.status === 409) {
    return action === "revoke"
      ? "That credential is already used or revoked, so it was not changed."
      : "The server reported a conflict. Refresh and try again.";
  }
  if (result.status === 400 && serverError === "invalid-label") {
    return "The passkey label must be 40 characters or fewer.";
  }
  if (result.status === 400) {
    return "The passkey could not be verified. Try again.";
  }
  return `The server returned an unexpected response (status ${result.status}).`;
}

function ceremonyErrorMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : "";

  if (name === "NotAllowedError") {
    return "The passkey prompt was cancelled or timed out. Try again.";
  }
  if (name === "NotSupportedError" || name === "SecurityError") {
    return "This browser or device cannot use a passkey on this site.";
  }
  if (name === "InvalidStateError") {
    return "This passkey is already registered. Sign in with it instead.";
  }

  const message = error instanceof Error ? error.message : "";
  return message
    ? `The passkey ceremony failed: ${message}`
    : "The passkey ceremony failed. Try again.";
}

function readErrorCode(body: unknown): string | null {
  if (!isRecord(body)) return null;
  return typeof body.error === "string" ? body.error : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function statusVariant(
  status: CredentialStatus,
): "secondary" | "outline" | "destructive" {
  if (status === "unused") return "secondary";
  if (status === "used") return "outline";
  return "destructive";
}

function summarise(credentials: Credential[]): string {
  const unused = credentials.filter(
    (credential) => credential.status === "unused",
  ).length;
  const used = credentials.filter(
    (credential) => credential.status === "used",
  ).length;
  const revoked = credentials.filter(
    (credential) => credential.status === "revoked",
  ).length;
  const total = `${credentials.length} ${credentials.length === 1 ? "credential" : "credentials"}`;
  return `${total}: ${unused} unused, ${used} used, ${revoked} revoked.`;
}

function formatDate(value: number): string {
  return dateFormatter.format(new Date(value));
}

function readStoredSession(): string | null {
  try {
    const value = window.sessionStorage.getItem(ADMIN_SESSION_KEY);
    if (value && value.length > 0) return value;
    window.sessionStorage.removeItem(ADMIN_SESSION_KEY);
    return null;
  } catch {
    return null;
  }
}

function writeStoredSession(token: string): void {
  try {
    window.sessionStorage.setItem(ADMIN_SESSION_KEY, token);
  } catch {
    // Storage can be blocked; the session still works in memory.
  }
}

function clearStoredSession(): void {
  try {
    window.sessionStorage.removeItem(ADMIN_SESSION_KEY);
  } catch {
    // Storage can be blocked; nothing to clear.
  }
}
