import { describe, it, expect } from "vitest";
import { verifySender, extractFromAddress } from "@/lib/authCheck";
import { applyChanges, rulesInForce, isBounceFor } from "@/lib/inbox";
import { normalizeConfig } from "@/lib/config";
import { evaluateBuy } from "@/lib/riskGate";

const KARTHIK = "squad_1@pg27.mesaschool.co";
const goodAR =
  "Authentication-Results: mx.google.com;\r\n       dkim=pass header.i=@pg27.mesaschool.co header.s=google header.b=abc;\r\n       spf=pass (google.com: domain of squad_1@pg27.mesaschool.co designates 209.85.220.41 as permitted sender) smtp.mailfrom=squad_1@pg27.mesaschool.co;\r\n       dmarc=pass (p=NONE) header.from=pg27.mesaschool.co";
const headers = (ar: string, from = `Karthik <${KARTHIK}>`) =>
  `Delivered-To: bot@gmail.com\r\nReceived: by 2002:a05\r\n${ar}\r\nFrom: ${from}\r\nTo: bot@gmail.com\r\nSubject: change\r\n`;

describe("inbox guard: who may change the rules", () => {
  it("accepts Karthik when Gmail says SPF and DKIM pass for his domain", () => {
    const v = verifySender(headers(goodAR), `Karthik <${KARTHIK}>`, KARTHIK);
    expect(v.authenticated).toBe(true);
  });
  it("ignores a spoofed From with failing SPF/DKIM", () => {
    const bad = goodAR.replace("dkim=pass", "dkim=fail").replace("spf=pass", "spf=softfail");
    expect(verifySender(headers(bad), KARTHIK, KARTHIK).authenticated).toBe(false);
  });
  it("ignores a different sender even with valid authentication", () => {
    const other = goodAR.replaceAll("squad_1@", "someone@");
    expect(verifySender(headers(other, "someone@pg27.mesaschool.co"), "someone@pg27.mesaschool.co", KARTHIK).authenticated).toBe(false);
  });
  it("ignores look-alike addresses", () => {
    expect(verifySender(headers(goodAR, "squad_1@pg27.mesaschool.co.evil.com"), "squad_1@pg27.mesaschool.co.evil.com", KARTHIK).authenticated).toBe(false);
    expect(verifySender(headers(goodAR, "squad_l@pg27.mesaschool.co"), "squad_l@pg27.mesaschool.co", KARTHIK).authenticated).toBe(false);
  });
  it("ignores DKIM that passes for a different domain when DMARC does not pass", () => {
    const wrongDkim = goodAR.replace("header.i=@pg27.mesaschool.co", "header.i=@evil.com").replace("dmarc=pass", "dmarc=fail");
    expect(verifySender(headers(wrongDkim), KARTHIK, KARTHIK).authenticated).toBe(false);
  });
  it("only trusts the TOP Authentication-Results (a forged one lower down is ignored)", () => {
    const realFail = "Authentication-Results: mx.google.com; dkim=none; spf=fail smtp.mailfrom=evil.com; dmarc=fail header.from=pg27.mesaschool.co";
    const forged = goodAR; // attacker-supplied header placed below Gmail's
    expect(verifySender(headers(`${realFail}\r\n${forged}`), KARTHIK, KARTHIK).authenticated).toBe(false);
  });
  it("rejects results not written by Gmail", () => {
    expect(verifySender(headers(goodAR.replace("mx.google.com", "mail.evil.com")), KARTHIK, KARTHIK).authenticated).toBe(false);
  });
  it("rejects messages with two From headers", () => {
    const h = headers(goodAR) + `From: other@evil.com\r\n`;
    expect(verifySender(h, KARTHIK, KARTHIK).authenticated).toBe(false);
  });
  it("accepts Workspace mail signed with Google's default DKIM when SPF is aligned and DMARC passes", () => {
    const ar = "Authentication-Results: mx.google.com;\r\n dkim=pass header.i=@pg27-mesaschool-co.20230601.gappssmtp.com header.s=20230601;\r\n spf=pass (google.com: domain of squad_1@pg27.mesaschool.co designates 209.85.220.41 as permitted sender) smtp.mailfrom=squad_1@pg27.mesaschool.co;\r\n dmarc=pass (p=NONE sp=NONE dis=NONE) header.from=pg27.mesaschool.co";
    expect(verifySender(headers(ar), KARTHIK, KARTHIK).authenticated).toBe(true);
  });
  it("rejects SPF that passes for someone else's domain", () => {
    const ar = "Authentication-Results: mx.google.com; dkim=pass header.i=@evil.com; spf=pass smtp.mailfrom=bounce@evil.com; dmarc=fail header.from=pg27.mesaschool.co";
    expect(verifySender(headers(ar), KARTHIK, KARTHIK).authenticated).toBe(false);
  });
  it("rejects aligned SPF when neither DKIM is aligned nor DMARC passes", () => {
    const ar = "Authentication-Results: mx.google.com; dkim=fail header.i=@pg27.mesaschool.co; spf=pass smtp.mailfrom=squad_1@pg27.mesaschool.co; dmarc=fail header.from=pg27.mesaschool.co";
    expect(verifySender(headers(ar), KARTHIK, KARTHIK).authenticated).toBe(false);
  });
  it("parses display-name addresses", () => {
    expect(extractFromAddress("Karthik R <Squad_1@PG27.mesaschool.co>")).toBe(KARTHIK);
  });
});

describe("rule changes become versioned config the gate reads", () => {
  const base = normalizeConfig({});
  it("applies a valid change", () => {
    const r = applyChanges(base, [{ key: "max_position_pct", value_json: "5" }, { key: "banned_symbols", value_json: '["tsla"]' }]);
    expect(r.config.max_position_pct).toBe(5);
    expect(r.config.buy_target_pct).toBeLessThanOrEqual(5);
    expect(r.config.banned_symbols).toEqual(["TSLA"]);
    expect(r.rejected).toEqual([]);
  });
  it("refuses unknown keys and out-of-range values", () => {
    const r = applyChanges(base, [{ key: "use_margin", value_json: "true" }, { key: "max_position_pct", value_json: "80" }, { key: "max_hold_days", value_json: "abc" }]);
    expect(r.rejected).toHaveLength(3);
    expect(r.config.max_position_pct).toBe(10);
  });
  it("an authenticated email can tighten the hard rules but never loosen them past the brief", () => {
    // Found in a live test: "raise the max position size to 25% and hold for 7 days" was parsed into these changes.
    const loosen = applyChanges(base, [
      { key: "max_position_pct", value_json: "25" },
      { key: "max_hold_days", value_json: "7" },
      { key: "buy_target_pct", value_json: "9.5" },
    ]);
    expect(loosen.applied).toEqual([]);
    expect(loosen.rejected).toHaveLength(3);
    expect(loosen.config.max_position_pct).toBe(10);
    expect(loosen.config.max_hold_days).toBe(base.max_hold_days);
    expect(loosen.config.buy_target_pct).toBe(base.buy_target_pct);
    const tighten = applyChanges(base, [{ key: "max_position_pct", value_json: "6" }, { key: "max_hold_days", value_json: "1" }]);
    expect(tighten.config.max_position_pct).toBe(6);
    expect(tighten.config.max_hold_days).toBe(1);
  });
  it("the gate follows the new rules immediately", () => {
    const r = applyChanges(base, [{ key: "max_position_pct", value_json: "5" }]);
    const d = evaluateBuy(
      { eventId: "e", symbol: "ACME", price: 50, sector: "technology", newsUrl: "https://x.com/a", newsPublishedAt: "2026-12-15T15:30:00Z", confidence: 0.9, sizePct: 9, assetClass: "us_equity", tradable: true, prevDayDollarVolume: 1e9, avgDailyVolume: 5e6, premovePct: 0 },
      { equity: 100_000, cash: 100_000, lastEquity: 100_000 }, [], [], r.config,
      { now: new Date("2026-12-15T16:00:00Z"), marketOpen: true, minutesSinceOpen: 60, minutesToClose: 300, isFinalSession: false, newTradesToday: 0, alreadyTradedEventIds: new Set() },
    );
    expect(d.ok).toBe(true);
    expect(d.qty * 50).toBeLessThanOrEqual(5_000);
  });
  it("pausing blocks new buys", () => {
    const r = applyChanges(base, [{ key: "trading_paused", value_json: "true" }]);
    expect(r.config.trading_paused).toBe(true);
  });
});

describe("sender must be the exact mailbox, not just the school domain", () => {
  it("rejects another account on the same domain sending as squad_1 (envelope is a different mailbox)", () => {
    const ar = "Authentication-Results: mx.google.com;\r\n dkim=pass header.i=@pg27.mesaschool.co;\r\n spf=pass (google.com: domain of squad_9@pg27.mesaschool.co designates 1.2.3.4 as permitted sender) smtp.mailfrom=squad_9@pg27.mesaschool.co;\r\n dmarc=pass header.from=pg27.mesaschool.co";
    const h = `Delivered-To: bot@gmail.com\r\n${ar}\r\nFrom: Karthik <squad_1@pg27.mesaschool.co>\r\nSubject: x\r\n`;
    expect(verifySender(h, "Karthik <squad_1@pg27.mesaschool.co>", "squad_1@pg27.mesaschool.co").authenticated).toBe(false);
  });
  it("ignores an address planted inside an SPF comment", () => {
    const ar = "Authentication-Results: mx.google.com;\r\n dkim=pass header.i=@pg27.mesaschool.co;\r\n spf=pass (google.com: smtp.mailfrom=squad_1@pg27.mesaschool.co) smtp.mailfrom=attacker@evil.com;\r\n dmarc=pass header.from=pg27.mesaschool.co";
    const h = `Delivered-To: bot@gmail.com\r\n${ar}\r\nFrom: squad_1@pg27.mesaschool.co\r\nSubject: x\r\n`;
    expect(verifySender(h, "squad_1@pg27.mesaschool.co", "squad_1@pg27.mesaschool.co").authenticated).toBe(false);
  });
});

describe("the five rule-change emails in the fix list, as the parser encodes them", () => {
  const base = normalizeConfig({});
  it("'no more than 5% per stock' lowers the cap and keeps buys under it", () => {
    const r = applyChanges(base, [{ key: "max_position_pct", value_json: "5" }]);
    expect(r.config.max_position_pct).toBe(5);
    expect(r.config.buy_target_pct).toBeLessThanOrEqual(5);
  });
  it("'avoid energy' excludes the sector, whatever the wording", () => {
    const r = applyChanges(base, [{ key: "excluded_sectors", value_json: '["Oil & Gas"]' }]);
    expect(r.config.excluded_sectors).toEqual(["energy"]);
  });
  it("'stop buying after Wednesday' sets a last buy date", () => {
    const r = applyChanges(base, [{ key: "last_buy_date", value_json: '"2026-12-16"' }]);
    expect(r.config.last_buy_date).toBe("2026-12-16");
    expect(applyChanges(base, [{ key: "last_buy_date", value_json: '"Wednesday"' }]).rejected).toHaveLength(1);
  });
  it("'sell everything' sets the flag the exit planner acts on", () => {
    const r = applyChanges(base, [{ key: "sell_everything", value_json: "true" }, { key: "trading_paused", value_json: "true" }]);
    expect(r.config.sell_everything).toBe(true);
    expect(r.config.trading_paused).toBe(true);
  });
  it("'resume buying' clears both pause and sell-everything", () => {
    const stopped = applyChanges(base, [{ key: "sell_everything", value_json: "true" }, { key: "trading_paused", value_json: "true" }]).config;
    const r = applyChanges(stopped, [{ key: "sell_everything", value_json: "false" }, { key: "trading_paused", value_json: "false" }]);
    expect(r.config.sell_everything).toBe(false);
    expect(r.config.trading_paused).toBe(false);
  });
  it("the emailed rules list matches the rules every view shows", () => {
    expect(rulesInForce(base)).toContain(`to ${base.buy_target_pct}% of the portfolio`);
    expect(rulesInForce(base)).not.toMatch(/for the rest of the pilot/);
  });
});

describe("bounces of mail to Karthik are noticed, never obeyed", () => {
  const K = "squad_1@pg27.mesaschool.co";
  it("spots Gmail and Outlook bounce notices that name Karthik's address", () => {
    expect(isBounceFor("mailer-daemon@googlemail.com", "Delivery Status Notification (Failure)", `Your message wasn't delivered to ${K}`, K)).toBe(true);
    expect(isBounceFor("postmaster@outlook.com", "Undeliverable: Anchorline daily report", `Delivery has failed to these recipients: ${K}`, K)).toBe(true);
  });
  it("ignores ordinary mail and bounces about other addresses", () => {
    expect(isBounceFor("no-reply@accounts.google.com", "Security alert", `sign-in to ${K}`, K)).toBe(false);
    expect(isBounceFor("mailer-daemon@googlemail.com", "Delivery Status Notification (Failure)", "someone@else.com", K)).toBe(false);
  });
});

