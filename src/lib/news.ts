import { alpaca } from "./alpaca";
import { env } from "./env";
import { kvGet, kvSet, sql } from "./db";
import { cluster, type RawItem } from "./dedupe";
import { plainText } from "./evidence";
import { decide, dupId } from "./decisions";

const WIRES: [RegExp, string][] = [
  [/business ?wire/i, "wire:businesswire"],
  [/globe ?newswire/i, "wire:globenewswire"],
  [/pr ?newswire/i, "wire:prnewswire"],
  [/accesswire/i, "wire:accesswire"],
];

/** Group Alpaca/Benzinga articles into a small number of trackable sources. */
export function alpacaSourceKey(source: string, author: string): string {
  for (const [re, key] of WIRES) if (re.test(author || "")) return key;
  return `news:${(source || "unknown").toLowerCase()}`;
}

async function fetchText(url: string, timeoutMs = 10000): Promise<string> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { "User-Agent": env.secUserAgent(), "Accept-Encoding": "gzip, deflate", Accept: "application/atom+xml,application/xml,text/xml,*/*" }, signal: ctl.signal, cache: "no-store" });
    if (!r.ok) throw new Error(`${url} -> ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(t);
  }
}

const decode = (s: string) =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const tag = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"));
  return m ? decode(m[1]) : "";
};

async function cikToTicker(): Promise<Record<string, string>> {
  const cached = await kvGet<{ at: number; map: Record<string, string> }>("sec_tickers");
  if (cached && Date.now() - cached.at < 3 * 86400_000) return cached.map;
  const json = JSON.parse(await fetchText("https://www.sec.gov/files/company_tickers.json", 15000)) as Record<string, { cik_str: number; ticker: string }>;
  const map: Record<string, string> = {};
  for (const v of Object.values(json)) if (!map[String(v.cik_str)]) map[String(v.cik_str)] = v.ticker.toUpperCase();
  await kvSet("sec_tickers", { at: Date.now(), map });
  return map;
}

const IMPORTANT_8K_ITEMS: Record<string, string> = {
  "1.01": "material agreement", "2.01": "acquisition or disposal completed", "2.02": "results of operations",
  "5.02": "executive change", "7.01": "Reg FD disclosure", "8.01": "other material event", "1.02": "agreement terminated",
  "2.05": "restructuring costs", "2.06": "impairment", "3.01": "delisting notice",
};

/** SEC asks for at most 10 requests a second and blocks bursts for a while; a filing feed every 3 minutes is plenty. */
async function secThrottled(): Promise<RawItem[]> {
  const now = Date.now();
  const st = (await kvGet<{ next: number }>("sec_next_fetch")) || { next: 0 };
  if (now < st.next) return [];
  try {
    const items = await fetchSec8K();
    await kvSet("sec_next_fetch", { next: now + 3 * 60_000 });
    return items;
  } catch (e) {
    // Refused (403/429) or down: back off 15 minutes. Alpaca news remains the main feed meanwhile.
    await kvSet("sec_next_fetch", { next: now + 15 * 60_000 });
    throw e;
  }
}

export async function fetchSec8K(): Promise<RawItem[]> {
  const xml = await fetchText("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&company=&dateb=&owner=include&count=100&output=atom");
  const map = await cikToTicker();
  const out: RawItem[] = [];
  for (const entry of xml.split(/<entry>/i).slice(1)) {
    const title = tag(entry, "title"); // "8-K - ACME CORP (0001234567) (Filer)"
    const summary = tag(entry, "summary");
    const updated = tag(entry, "updated");
    const link = (entry.match(/<link[^>]*href="([^"]+)"/i) || [])[1];
    const cik = (title.match(/\((\d{4,10})\)/) || [])[1];
    if (!title.startsWith("8-K") || !cik || !link) continue;
    const ticker = map[String(Number(cik))];
    if (!ticker) continue;
    const items = [...summary.matchAll(/Item (\d\.\d\d)/g)].map((m) => m[1]);
    const named = items.filter((i) => IMPORTANT_8K_ITEMS[i]).map((i) => `Item ${i} (${IMPORTANT_8K_ITEMS[i]})`);
    if (!named.length) continue;
    const company = title.replace(/^8-K - /, "").replace(/\s*\(\d+\).*$/, "");
    out.push({
      symbol: ticker,
      headline: `${company} files 8-K: ${named.join(", ")}`,
      summary: summary.slice(0, 600),
      url: link.startsWith("http") ? link : `https://www.sec.gov${link}`,
      sourceKey: "sec:8-K",
      publishedAt: new Date(updated || Date.now()).toISOString(),
    });
  }
  return out;
}

/** Macro releases: stored as context for the debate, never traded on their own. */
export async function fetchMacro(): Promise<RawItem[]> {
  const feeds: [string, string][] = [
    ["https://www.federalreserve.gov/feeds/press_all.xml", "macro:fed"],
    ["https://www.bls.gov/feed/bls_latest.rss", "macro:bls"],
    ["https://apps.bea.gov/rss/rss.xml", "macro:bea"],
  ];
  const out: RawItem[] = [];
  await Promise.all(
    feeds.map(async ([url, key]) => {
      try {
        const xml = await fetchText(url);
        for (const item of xml.split(/<item[ >]/i).slice(1, 8)) {
          const headline = tag(item, "title");
          const link = tag(item, "link");
          const pub = tag(item, "pubDate") || tag(item, "dc:date");
          if (!headline || !link) continue;
          out.push({ symbol: null, headline, summary: tag(item, "description").slice(0, 400), url: link, sourceKey: key, publishedAt: new Date(pub || Date.now()).toISOString() });
        }
      } catch {
        /* a macro feed being down never blocks trading */
      }
    }),
  );
  return out;
}

export async function fetchAlpacaNews(sinceIso: string): Promise<RawItem[]> {
  const news = await alpaca.news(sinceIso);
  const out: RawItem[] = [];
  for (const n of news) {
    const syms = (n.symbols || []).filter((s) => /^[A-Z]{1,5}(\.[A-Z])?$/.test(s));
    // Round-ups that tag many tickers are not a specific event for any one of them.
    if (syms.length === 0 || syms.length > 3) continue;
    for (const s of syms.slice(0, 2)) {
      out.push({
        symbol: s, headline: n.headline, summary: (n.summary || "").slice(0, 600), url: n.url,
        sourceKey: alpacaSourceKey(n.source, n.author), publishedAt: n.created_at,
        content: n.content ? plainText(n.content).slice(0, 6000) : undefined,
      });
    }
  }
  return out;
}

/** Ingest + dedupe. Returns how many new events were stored, and which sources failed. */
export async function ingest(now = new Date(), sessionDate?: string) {
  const later = "Read. Waiting for the AI screen, which runs from 45 minutes before the US open.";
  const last = await kvGet<string>("last_ingest_at");
  const since = new Date(Math.max(now.getTime() - 3 * 3600_000, last ? new Date(last).getTime() - 10 * 60000 : 0));
  const failures: string[] = [];
  const results = await Promise.allSettled([fetchAlpacaNews(since.toISOString()), secThrottled(), fetchMacro()]);
  const names = ["alpaca", "sec", "macro"];
  const items: RawItem[] = [];
  results.forEach((r, i) => (r.status === "fulfilled" ? items.push(...r.value) : failures.push(`${names[i]}: ${String(r.reason).slice(0, 200)}`)));
  const fresh = items.filter((i) => now.getTime() - new Date(i.publishedAt).getTime() < 24 * 3600_000 && /^https?:\/\//.test(i.url));

  const existing = await sql()`select id, symbol, headline, published_at::text from news_events where published_at > ${new Date(now.getTime() - 24 * 3600_000)}`;
  const known = new Set(
    (await sql()`select url from news_events where first_seen_at > ${new Date(now.getTime() - 48 * 3600_000)}`).map((r) => r.url as string),
  );
  const events = cluster(fresh.filter((i) => !known.has(i.url)), existing as never);
  let created = 0;
  for (const e of events) {
    if (e.existingId) {
      await sql()`update news_events set corroborations = corroborations || ${sql().json(e.corroborations as never)} where id = ${e.existingId}`;
      if (e.item.symbol) await decide({ id: dupId(e.item.url), eventId: e.existingId, symbol: e.item.symbol, headline: e.item.headline, url: e.item.url, sourceKey: e.item.sourceKey, publishedAt: e.item.publishedAt, stage: "deduped", outcome: "skipped", category: "duplicate", reason: "Same event as a report already counted, so it counts once (kept as a second source).", now, sessionDate }).catch(() => {});
      continue;
    }
    const r = await sql()`insert into news_events (id, symbol, headline, summary, content, url, source_key, published_at, corroborations, stage)
      values (${e.id}, ${e.item.symbol}, ${e.item.headline}, ${e.item.summary}, ${e.item.content ?? null}, ${e.item.url}, ${e.item.sourceKey}, ${e.item.publishedAt},
              ${sql().json(e.corroborations as never)}, ${e.item.symbol ? "new" : "context"})
      on conflict (id) do nothing returning id`;
    created += r.length;
    if (r.length && e.item.symbol) {
      await decide({ id: e.id, symbol: e.item.symbol, headline: e.item.headline, url: e.item.url, sourceKey: e.item.sourceKey, publishedAt: e.item.publishedAt, stage: "ingested", outcome: "waiting", category: "waiting", reason: later, now, sessionDate }).catch(() => {});
      for (const c of e.corroborations) await decide({ id: dupId(c.url), eventId: e.id, symbol: e.item.symbol, headline: c.headline, url: c.url, sourceKey: c.sourceKey, publishedAt: e.item.publishedAt, stage: "deduped", outcome: "skipped", category: "duplicate", reason: "Same event as another report in this batch, so it counts once (kept as a second source).", now, sessionDate }).catch(() => {});
    }
  }
  if (failures.length < 3) await kvSet("last_ingest_at", now.toISOString());
  return { fetched: items.length, created, failures, alpacaOk: results[0].status === "fulfilled" };
}
