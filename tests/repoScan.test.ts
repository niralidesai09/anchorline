import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { assertPaperKey } from "@/lib/env";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(p) ? [p] : [];
  });
}
const src = files("src").map((p) => ({ p, s: readFileSync(p, "utf8") }));

describe("repo safety scans", () => {
  it("only the executor sends, cancels or closes orders", () => {
    const callers = src.filter(({ p, s }) => p !== join("src", "lib", "alpaca.ts") && /\b(submitOrder|cancelOrder|closePosition)\s*\(/.test(s)).map((x) => x.p);
    expect(callers).toEqual([join("src", "lib", "executor.ts")]);
  });
  it("no code points at the live trading endpoint", () => {
    const live = src.filter(({ s }) => /https:\/\/api\.alpaca\.markets/.test(s)).map((x) => x.p);
    expect(live).toEqual([]);
  });
  it("no secrets, env files or prompt files are tracked by git", () => {
    const tracked = execSync("git ls-files", { encoding: "utf8" }).split("\n").filter(Boolean);
    expect(tracked.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && f !== ".env.example")).toEqual([]);
    expect(tracked.filter((f) => /prompt/i.test(f))).toEqual([]);
    const leaked = src.filter(({ s }) => /sk-ant-[A-Za-z0-9_-]{20,}|PK[A-Z0-9]{18,}/.test(s)).map((x) => x.p);
    expect(leaked).toEqual([]);
  });
  it("refuses a live (non-PK) Alpaca key", () => {
    expect(() => assertPaperKey("AKLIVEKEY123")).toThrow(/REFUSING/);
    expect(() => assertPaperKey("PKPAPERKEY123")).not.toThrow();
  });
});
