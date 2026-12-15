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
  const arRaw = topAuthResults(rawHeaders);
  // Drop (comments): Gmail puts the sender-chosen envelope address inside one, which must not be parsed as a result.
  const ar = arRaw ? arRaw.replace(/\([^)]*\)/g, " ") : null;
  if (!ar) return { authenticated: false, detail: "no Authentication-Results header" };
  if (!/^mx\.google\.com\b/i.test(ar.trim())) return { authenticated: false, detail: "top Authentication-Results was not written by Gmail" };
  const domain = allowed.split("@")[1].toLowerCase();
  const aligned = (d: string) => d === domain || d.endsWith(`.${domain}`);
  // SPF must pass for the envelope sender, and that sender must be exactly Karthik's mailbox
  // (not just any account on the same school domain).
  const spfMailFrom = (ar.match(/\bspf=pass\b[^;]*?smtp\.mailfrom=([^\s;]+)/i) || [])[1]?.toLowerCase();
  const spf = !!spfMailFrom && spfMailFrom === allowed.toLowerCase();
  const dkimDomains = [...ar.matchAll(/dkim=pass[^;]*?header\.(?:i|d)=@?([a-z0-9.-]+)/gi)].map((m) => m[1].toLowerCase());
  const dkimAligned = dkimDomains.some(aligned);
  const dmarcFrom = (ar.match(/\bdmarc=pass\b[^;]*?header\.from=([a-z0-9.-]+)/i) || [])[1]?.toLowerCase();
  const dmarc = !!dmarcFrom && aligned(dmarcFrom);
  // Accept: SPF aligned AND (DKIM aligned OR DMARC pass). Google Workspace domains without a custom
  // DKIM key sign as *.gappssmtp.com, so DMARC (via aligned SPF) is the second proof for them.
  if (spf && (dkimAligned || dmarc)) {
    return { authenticated: true, detail: `spf=pass (${spfMailFrom})${dkimAligned ? `, dkim=pass (${domain})` : ""}${dmarc ? ", dmarc=pass" : ""}` };
  }
  return { authenticated: false, detail: `spf aligned=${spf}, dkim aligned=${dkimAligned}, dmarc pass=${dmarc}${dkimDomains.length ? ` (dkim signed by ${dkimDomains.join(",")})` : ""}` };
}
