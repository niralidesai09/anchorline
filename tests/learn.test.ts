import { describe, it, expect } from "vitest";
import { nextTrust, sizeFor, TRUST_MIN, TRUST_MAX } from "@/lib/learn";
import { cluster, jaccard, tokens } from "@/lib/dedupe";
import { alpacaSourceKey } from "@/lib/news";

describe("source learning", () => {
  it("a trade that beats the market raises trust; one that lags lowers it", () => {
    expect(nextTrust(1, 2, 0).trust).toBeGreaterThan(1);
    expect(nextTrust(1, -2, 0).trust).toBeLessThan(1);
  });
  it("a lucky market day does not reward a source: same return as SPY = no change", () => {
    expect(nextTrust(1, 0, 0).trust).toBe(1);
  });
  it("moves gently: one huge trade shifts trust by under 0.1", () => {
    expect(Math.abs(nextTrust(1, 50, 0).trust - 1)).toBeLessThan(0.1);
  });
  it("steps get smaller as a source builds a track record", () => {
    expect(Math.abs(nextTrust(1, 2, 20).step)).toBeLessThan(Math.abs(nextTrust(1, 2, 0).step));
  });
  it("a source that keeps leading it wrong counts for less over time", () => {
    let t = 1;
    for (let i = 0; i < 30; i++) t = nextTrust(t, -3, i).trust;
    expect(t).toBeLessThan(0.6);
    expect(t).toBeGreaterThanOrEqual(TRUST_MIN);
  });
  it("trust stays within bounds", () => {
    let t = 1;
    for (let i = 0; i < 500; i++) t = nextTrust(t, 10, 0).trust;
    expect(t).toBeLessThanOrEqual(TRUST_MAX);
  });
  it("trust and confidence scale size down, never above the target", () => {
    expect(sizeFor(9, 1.5, 0.9)).toBeLessThanOrEqual(9);
    expect(sizeFor(9, 0.5, 0.9)).toBeCloseTo(4.5);
    expect(sizeFor(9, 1, 0.6)).toBeLessThan(sizeFor(9, 1, 0.8));
  });
});

describe("dedupe", () => {
  const at = "2026-12-15T13:00:00Z";
  it("five outlets reporting one event count once", () => {
    const items = [
      "Acme Corp Q3 earnings beat estimates, raises full-year guidance",
      "Acme Q3 earnings beat estimates and raises full year guidance",
      "Acme Corp beats Q3 earnings estimates, raises guidance for full-year",
      "ACME Q3 earnings beat; raises full-year guidance",
      "Acme raises full-year guidance after Q3 earnings beat estimates",
    ].map((h, i) => ({ symbol: "ACME", headline: h, summary: "", url: `https://n${i}.com/a`, sourceKey: "news:benzinga", publishedAt: at }));
    const ev = cluster(items, []);
    expect(ev).toHaveLength(1);
    expect(ev[0].corroborations.length).toBe(4);
  });
  it("different events for the same stock stay separate", () => {
    const ev = cluster([
      { symbol: "ACME", headline: "Acme wins $2B Pentagon contract", summary: "", url: "https://a.com/1", sourceKey: "x", publishedAt: at },
      { symbol: "ACME", headline: "Acme CFO resigns effective immediately", summary: "", url: "https://a.com/2", sourceKey: "x", publishedAt: at },
    ], []);
    expect(ev).toHaveLength(2);
  });
  it("same words, different stock = different event", () => {
    expect(cluster([
      { symbol: "AAA", headline: "Company announces $1B buyback", summary: "", url: "https://a.com/1", sourceKey: "x", publishedAt: at },
      { symbol: "BBB", headline: "Company announces $1B buyback", summary: "", url: "https://a.com/2", sourceKey: "x", publishedAt: at },
    ], [])).toHaveLength(2);
  });
  it("token similarity basics", () => {
    expect(jaccard(tokens("a b c"), tokens("a b c"))).toBe(0);
    expect(jaccard(tokens("alpha beta gamma"), tokens("alpha beta gamma"))).toBe(1);
  });
  it("groups wire services as their own sources", () => {
    expect(alpacaSourceKey("benzinga", "Business Wire")).toBe("wire:businesswire");
    expect(alpacaSourceKey("benzinga", "Benzinga Newsdesk")).toBe("news:benzinga");
  });
});
