import { routePartykitRequest } from "partyserver";
import { REGISTRY_INSTANCE_NAME, RegistryServer } from "./registry";
import { SessionServer } from "./session";

export { RegistryServer, SessionServer };

const REGISTRY_PATHS = new Set([
  "/admin/credentials",
  "/admin/passkey/register/options",
  "/admin/passkey/register/verify",
  "/admin/passkey/login/options",
  "/admin/passkey/login/verify",
  "/sessions",
  "/internal/release-pin",
]);

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/health") {
      return Response.json({ ok: true });
    }
    if (REGISTRY_PATHS.has(pathname)) {
      const id = env.RegistryServer.idFromName(REGISTRY_INSTANCE_NAME);
      return env.RegistryServer.get(id).fetch(request);
    }

    return (
      (await routePartykitRequest(request, env)) ??
      new Response("Not found", { status: 404 })
    );
  },
} satisfies ExportedHandler<Env>;
