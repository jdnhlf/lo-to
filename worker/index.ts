import { routePartykitRequest, Server, type Connection } from "partyserver";
import { REGISTRY_INSTANCE_NAME, RegistryServer } from "./registry";

export { RegistryServer };

export class SessionServer extends Server<Env> {
  static options = { hibernate: true };

  onMessage(connection: Connection, message: string) {
    connection.send(message);
  }
}

const REGISTRY_PATHS = new Set(["/admin/credentials", "/sessions"]);

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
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
