/**
 * Decide whether an email really came from the one address allowed to change the rules.
 * We trust ONLY the top-most Authentication-Results header written by Gmail's own servers
 * (authserv-id mx.google.com). Headers further down can be forged by the sender.
 */
export interface AuthVerdict {
  authenticated: boolean;
  detail: string;
}

export function extractFromAddress(fromHeader: string): string {
  const m = fromHeader.match(/<([^>]+)>/);
  return (m ? m[1] : fromHeader).trim().toLowerCase();
}

export function topAuthResults(rawHeaders: string): string | null {
  // Unfold continuation lines, then take the first Authentication-Results header.
  const unfolded = rawHeaders.replace(/\r?\n[ \t]+/g, " ");
  const line = unfolded.split(/\r?\n/).find((l) => /^authentication-results:/i.test(l));
  return line ? line.replace(/^authentication-results:\s*/i, "") : null;
}

export function verifySender(rawHeaders: string, fromHeader: string, allowed: string): AuthVerdict {
  const from = extractFromAddress(fromHeader);
  if (from !== allowed.toLowerCase()) return { authenticated: false, detail: `From is ${from}, not the allowed address` };
  const fromCount = (rawHeaders.replace(/\r?\n[ \t]+/g, " ").match(/^from:/gim) || []).length;
  if (fromCount !== 1) return { authenticated: false, detail: "message has more than one From header" };
  const ar = topAuthResults(rawHeaders);
  if (!ar) return { authenticated: false, detail: "no Authentication-Results header" };
  if (!/^mx\.google\.com\b/i.test(ar.trim())) return { authenticated: false, detail: "top Authentication-Results was not written by Gmail" };
  const domain = allowed.split("@")[1].toLowerCase();
  const spf = /\bspf=pass\b/i.test(ar);
  const dkimMatch = [...ar.matchAll(/dkim=pass[^;]*?header\.(?:i|d)=@?([a-z0-9.-]+)/gi)].map((m) => m[1].toLowerCase());
  const dkimAligned = dkimMatch.some((d) => d === domain || d.endsWith(`.${domain}`));
  const dmarc = /\bdmarc=pass\b/i.test(ar);
  if (spf && dkimAligned) return { authenticated: true, detail: `spf=pass, dkim=pass (${domain})${dmarc ? ", dmarc=pass" : ""}` };
  return { authenticated: false, detail: `spf=${spf ? "pass" : "fail"}, dkim aligned=${dkimAligned}, dmarc=${dmarc ? "pass" : "fail"}` };
}
