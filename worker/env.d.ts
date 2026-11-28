declare namespace Cloudflare {
  interface Env {
    SessionServer: DurableObjectNamespace<import("./index").SessionServer>;
    RegistryServer: DurableObjectNamespace<import("./registry").RegistryServer>;
    ADMIN_TOKEN: string;
    ADMIN_ORIGIN: string;
    TOKEN_SECRET: string;
  }

  interface GlobalProps {
    mainModule: typeof import("./index");
    durableNamespaces: "SessionServer" | "RegistryServer";
  }
}

type Env = Cloudflare.Env;
