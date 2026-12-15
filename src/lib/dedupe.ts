import { createHash } from "node:crypto";

const STOP = new Set("a an the and or of to in on for with by at from as is are was be its it this that inc corp co ltd plc llc announces announced reports reported says said".split(" "));

export function tokens(text: string): Set<string> {
  return new Set(
    text.toLowerCase().replace(/[^a-z0-9$%. ]+/g, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)),
  );
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export function eventId(symbol: string | null, headline: string): string {
  const norm = [...tokens(headline)].sort().join(" ");
  return createHash("sha256").update(`${symbol || "-"}|${norm}`).digest("hex").slice(0, 24);
}

export interface RawItem {
  symbol: string | null;
  headline: string;
  summary: string;
  url: string;
  sourceKey: string;
  publishedAt: string;
  /** Plain-text article body snapshot, kept so the reason stays checkable if the link dies. */
  content?: string;
}

/**
 * Cluster items about the same event. Same symbol + headline similarity >= 0.45 within 12h
 * counts as one event; later items become corroborations of the first.
 */
export function cluster(items: RawItem[], existing: { id: string; symbol: string | null; headline: string; published_at: string }[]) {
  const events: { id: string; item: RawItem; corroborations: { url: string; sourceKey: string; headline: string }[]; existingId?: string }[] = [];
  const sorted = [...items].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  for (const it of sorted) {
    const tk = tokens(it.headline);
    const near = (h: string, sym: string | null, ts: string) =>
      sym === it.symbol && Math.abs(new Date(ts).getTime() - new Date(it.publishedAt).getTime()) < 12 * 3600_000 && jaccard(tk, tokens(h)) >= 0.45;
    const ex = existing.find((e) => near(e.headline, e.symbol, e.published_at));
    if (ex) {
      events.push({ id: ex.id, item: it, corroborations: [{ url: it.url, sourceKey: it.sourceKey, headline: it.headline }], existingId: ex.id });
      continue;
    }
    const prior = events.find((e) => !e.existingId && near(e.item.headline, e.item.symbol, e.item.publishedAt));
    if (prior) {
      if (prior.item.url !== it.url) prior.corroborations.push({ url: it.url, sourceKey: it.sourceKey, headline: it.headline });
      continue;
    }
    events.push({ id: eventId(it.symbol, it.headline), item: it, corroborations: [] });
  }
  return events;
}
