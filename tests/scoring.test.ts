import { describe, it, expect } from "vitest";
import { catchUpSize, companyNamed, computeScore, passMark, sizeFromScore, finalEventType, checkFdaLabel, type ScoreInput } from "@/lib/scoring";

const base: ScoreInput = {
  eventType: "contract_win", direction: "up", aiConfidence: 0.95, aiImpact: 0.9, aiSurprise: 0.9, statedAmountUsd: 0, marketCapUsd: 0,
  isRumor: false, isAnalyst: false, sourceTrust: 0.9, hoursOpenSinceNews: 1.5, hoursClosedSinceNews: 0, movePctSinceNews: 4, rvol: 1.4, spyDayPct: 0.2,
};

describe("buy score", () => {
  it("multiplies the eight factors and adds 0.10 when another source confirms", () => {
    const a = computeScore(base, false);
    const b = computeScore(base, true);
    const f = a.factors;
    const product = f.impact * f.surprise * f.confidence * f.sourceTrust * f.freshness * f.roomToMove * f.marketConfirmation * f.marketRegime;
    expect(a.score).toBeCloseTo(product, 2);
    expect(b.score).toBeCloseTo(a.score + 0.1, 2);
  });
  it("scores 0 for bad news, macro news, 'other' and anything not clearly good, even with a confirming source", () => {
    for (const eventType of ["bad_news", "macro", "other"] as const) expect(computeScore({ ...base, eventType }, true).score).toBe(0);
    expect(computeScore({ ...base, direction: "unclear" }, true).score).toBe(0);
  });
  it("room to move: 1.0 up to +2%, 0.3 at +8% or more; a move against the news cuts confirmation to 0.3", () => {
    expect(computeScore({ ...base, movePctSinceNews: 1 }, false).factors.roomToMove).toBe(1);
    expect(computeScore({ ...base, movePctSinceNews: 12 }, false).factors.roomToMove).toBe(0.3);
    expect(computeScore({ ...base, movePctSinceNews: -2 }, false).factors.marketConfirmation).toBe(0.3);
  });
  it("freshness counts closed-market hours at 10%", () => {
    const overnight = computeScore({ ...base, hoursOpenSinceNews: 0.2, hoursClosedSinceNews: 12 }, false).factors.freshness;
    expect(overnight).toBeCloseTo(Math.exp(-(0.2 + 1.2) / 6), 2);
  });
  it("market regime shrinks the score on a falling market", () => {
    expect(computeScore({ ...base, spyDayPct: -1 }, false).factors.marketRegime).toBe(0.8);
    expect(computeScore({ ...base, spyDayPct: -2 }, false).factors.marketRegime).toBe(0.5);
  });
  it("rumours and analyst notes get lower source trust; earnings confidence is capped at 0.6 without estimates", () => {
    expect(computeScore({ ...base, isRumor: true, sourceTrust: 1.2 }, false).factors.sourceTrust).toBe(0.3);
    expect(computeScore({ ...base, isAnalyst: true, sourceTrust: 1.2 }, false).factors.sourceTrust).toBe(0.5);
    expect(computeScore({ ...base, eventType: "earnings" }, false).factors.confidence).toBe(0.6);
  });
  it("every factor and the score stay within range for random inputs", () => {
    for (let i = 0; i < 2000; i++) {
      const r = () => Math.random() * 4 - 1;
      const s = computeScore({ ...base, aiConfidence: r(), aiImpact: r(), aiSurprise: r(), sourceTrust: r() * 2, hoursOpenSinceNews: r() * 30, hoursClosedSinceNews: r() * 30, movePctSinceNews: r() * 20, rvol: Math.random() < 0.2 ? null : r() * 5, spyDayPct: r() * 3, statedAmountUsd: r() * 1e9, marketCapUsd: r() * 1e10 }, Math.random() < 0.5);
      expect(s.score).toBeGreaterThanOrEqual(0);
      expect(s.score).toBeLessThanOrEqual(1.6);
      for (const v of Object.values(s.factors)) expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe("FDA label check", () => {
  it("keeps US FDA approvals and successful Phase 3 trials, rejects the rest", () => {
    expect(checkFdaLabel("FDA approves Acme's drug for migraine")).toBe(true);
    expect(checkFdaLabel("Phase 3 trial met its primary endpoint")).toBe(true);
    expect(checkFdaLabel("Positive Phase 2 data presented at conference")).toBe(false);
    expect(checkFdaLabel("FDA accepted the filing for review, PDUFA date set")).toBe(false);
    expect(checkFdaLabel("Orphan drug designation granted in Australia")).toBe(false);
    expect(checkFdaLabel("Alpha Tau Medical Receives FDA Approval for OUTSMART Clinical Trial")).toBe(false);
    expect(finalEventType({ event_type: "fda_approval", direction: "up" }, "Phase 2 results positive")).toBe("other");
    expect(finalEventType({ event_type: "contract_win", direction: "down" }, "x")).toBe("bad_news");
    expect(finalEventType({ event_type: "acquisition_target", direction: "up" }, "Palo Alto Networks to Acquire Clutch Security")).toBe("other");
    expect(finalEventType({ event_type: "acquisition_target", direction: "up" }, "Acme agrees to be acquired by Globex for $40 a share")).toBe("acquisition_target");
  });
});

describe("pass mark and size", () => {
  it("is 0.08 normally, and only steps down on the final night while short of 20 trades, never below 0.05", () => {
    expect(passMark(0.08, { isFinalSession: false, minutesToClose: 60, tradesSoFar: 0 }).mark).toBe(0.08);
    expect(passMark(0.08, { isFinalSession: true, minutesToClose: 360, tradesSoFar: 3 }).mark).toBe(0.08);
    expect(passMark(0.08, { isFinalSession: true, minutesToClose: 320, tradesSoFar: 3 }).mark).toBe(0.06);
    expect(passMark(0.08, { isFinalSession: true, minutesToClose: 200, tradesSoFar: 3 }).mark).toBe(0.05);
    expect(passMark(0.08, { isFinalSession: true, minutesToClose: 100, tradesSoFar: 20 }).mark).toBe(0.08);
    expect(passMark(0.05, { isFinalSession: true, minutesToClose: 100, tradesSoFar: 0 }).mark).toBe(0.05);
  });
  it("on the last night, splits the free cash across the buys still needed", () => {
    expect(catchUpSize(5.5, 12, 4)).toBe(3);
    expect(catchUpSize(5.5, 40, 4)).toBe(5.5);
    expect(catchUpSize(5.5, 2, 4)).toBe(1);
    expect(catchUpSize(5.5, 12, 0)).toBe(5.5);
  });
  it("sizes 5% at the pass mark, rising to 9% at a score of 0.8, never more", () => {
    expect(sizeFromScore(0.08, 0.08, 9)).toBe(5);
    expect(sizeFromScore(0.8, 0.08, 9)).toBe(9);
    expect(sizeFromScore(1.4, 0.08, 9)).toBe(9);
    expect(sizeFromScore(0.07, 0.08, 9)).toBe(0);
  });
});

describe("company named in the story", () => {
  it("matches the real company and rejects wrong tickers and funds", () => {
    expect(companyNamed("Wolfspeed, Inc. Common Stock", "Wolfspeed and Micron Announce $600 Million Strategic Collaboration")).toBe(true);
    expect(companyNamed("GE Vernova Inc.", "GE Vernova Independent Non-Executive Chair Acquires Additional Shares")).toBe(true);
    expect(companyNamed("Alibaba Group Holding Limited American Depositary Shares", "Alibaba Reports Annualized AI Revenue")).toBe(true);
    expect(companyNamed("iShares National Muni Bond ETF", "Mühlbauer Holding AG Secures Major Contract")).toBe(false);
    expect(companyNamed("Energizer Holdings, Inc.", "Siemens Energy Signs €2.7 Billion Service Contract")).toBe(false);
    expect(companyNamed("Ormat Technologies, Inc.", "Orange Partners with Hiya")).toBe(false);
    expect(companyNamed("The Walt Disney Company", "Disney Receives Court Approval")).toBe(true);
    expect(companyNamed("Amazon.com, Inc.", "Amazon signs contract with Relativity Space")).toBe(true);
  });
});
