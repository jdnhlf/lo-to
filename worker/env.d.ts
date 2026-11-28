declare namespace Cloudflare {
  interface Env {
    SessionServer: DurableObjectNamespace<import("./index").SessionServer>;
  }

  interface GlobalProps {
    mainModule: typeof import("./index");
    durableNamespaces: "SessionServer";
  }
}

type Env = Cloudflare.Env;
