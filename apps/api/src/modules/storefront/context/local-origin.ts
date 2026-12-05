/** The port `pnpm --filter @devsfleet/storefront dev` serves on. */
export const STOREFRONT_DEV_PORT = 3002;

/** localhost, 127.0.0.1 and any `*.localhost` name: a shop on this machine, never on the internet. */
export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h.endsWith(".localhost");
}

/**
 * A shop address as a browser can reach it. A local address with no port
 * (`http://cholti.localhost`, `https://localhost`) means the storefront dev
 * server; nothing listens on port 80 or 443 there, so the shop would refuse
 * the connection. Any other address, or a local one with a port, is left as
 * it is.
 */
export function reachableOrigin(address: string): string {
  const trimmed = address.replace(/\/+$/, "");
  try {
    const url = new URL(trimmed);
    if (isLocalHost(url.hostname) && !url.port) return `http://${url.hostname}:${STOREFRONT_DEV_PORT}${url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, "")}`;
  } catch {
    // Not a URL: leave it for the caller's own handling.
  }
  return trimmed;
}
