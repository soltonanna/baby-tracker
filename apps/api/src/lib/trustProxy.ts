/**
 * Decides which forwarded addresses to trust, so that `req.ip` is the visitor.
 *
 * Measured on Render on 2026-12-24, nearest address first:
 *
 *   direct:           socket, Render, Cloudflare, visitor
 *   via static site:  socket, Render, Cloudflare, site proxy, Cloudflare, Cloudflare, visitor
 *
 * Anything further away was sent by the caller and can be fake. A single hop
 * count cannot serve both: the longer one would accept a fake address from
 * anyone who calls the API directly. The longer path is therefore trusted only
 * when the address at the end of the short one is the static site's proxy.
 *
 * If that proxy's address changes, its visitors share one rate limit again
 * until the setting is updated; the limit is never switched off.
 */
export function createProxyTrust(
  hops: number,
  siteProxyIps: readonly string[],
): (address: string, index: number) => boolean {
  const siteProxies = new Set(siteProxyIps);

  // Express asks about each address in turn and stops at the first refusal, so
  // an index above `hops` is reached only through a known site proxy.
  return (address, index) => {
    if (index === hops) {
      return siteProxies.has(address);
    }
    return index < hops * 2;
  };
}
