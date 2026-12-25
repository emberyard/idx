/**
 * Ticket 2000: the paired Mac's name, from the addresses the phone already holds. A Tailscale or `.local` host name starts with the Mac's own
 * name. An IP or a relay address names no computer: undefined, and the screen says "Your Mac".
 */
export function macNameOf(host: { origin: string; addresses?: readonly string[] | undefined } | null | undefined): string | undefined {
  if (!host) return undefined;
  const names = [host.origin, ...(host.addresses ?? [])].map((a) => /^[a-z]+:\/\/([^/:[\]]+)/i.exec(a)?.[1] ?? '');
  const hit = names.find((n) => /\.ts\.net\.?$/i.test(n)) ?? names.find((n) => /\.local\.?$/i.test(n));
  return hit?.split('.')[0] || undefined;
}
