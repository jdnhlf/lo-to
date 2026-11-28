type ScanTarget =
  { kind: "ticket"; path: string } | { kind: "join"; pin: string };

export function readScanTarget(
  value: string,
  origin: string,
): ScanTarget | null {
  if (!origin) return null;

  let url: URL;
  try {
    url = new URL(value, origin);
  } catch {
    return null;
  }

  if (url.origin !== origin) return null;

  const ticket = /^\/t\/([^/]+)$/.exec(url.pathname);
  if (ticket && !url.search && !url.hash) {
    return { kind: "ticket", path: `/t/${ticket[1]}` };
  }

  if (url.pathname === "/join" && !url.hash) {
    const pin = url.searchParams.get("pin");
    if (pin !== null && /^\d{6}$/.test(pin)) {
      return { kind: "join", pin };
    }
  }

  return null;
}
