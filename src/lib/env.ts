// Every secret comes from environment variables. Nothing here is ever logged.

export const PAPER_BASE_URL = "https://paper-api.alpaca.markets";
export const DATA_BASE_URL = "https://data.alpaca.markets";

/** The only email address allowed to change the pilot's rules, and where reports go. */
export const KARTHIK_EMAIL = (process.env.KARTHIK_EMAIL || "squad_1@pg27.mesaschool.co").toLowerCase();

function req(name: string): string {
  const v = process.env[name];
  if (!v || !v.trim()) throw new Error(`Missing environment variable ${name}`);
  return v.trim();
}

export function opt(name: string, fallback = ""): string {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : fallback;
}

/**
 * Hard rule 1: paper endpoint only. If ALPACA_BASE_URL is set to anything other than
 * the paper URL, the system refuses to start. There is no code path to a live endpoint.
 */
export function assertPaperOnly(): void {
  const configured = opt("ALPACA_BASE_URL", PAPER_BASE_URL).replace(/\/+$/, "");
  if (configured !== PAPER_BASE_URL) {
    throw new Error(
      `REFUSING TO START: ALPACA_BASE_URL is "${configured}". Only ${PAPER_BASE_URL} is allowed.`,
    );
  }
}

/** Paper key IDs start with "PK"; live keys start with "AK". A live key is refused. */
export function assertPaperKey(keyId: string): void {
  if (!/^PK/.test(keyId)) throw new Error("REFUSING TO START: ALPACA_KEY_ID is not a paper key (paper keys start with PK).");
}

export function alpacaKeys() {
  assertPaperOnly();
  const keyId = req("ALPACA_KEY_ID");
  assertPaperKey(keyId);
  return { keyId, secret: req("ALPACA_SECRET_KEY") };
}

export const env = {
  databaseUrl: () => req("DATABASE_URL"),
  cronSecret: () => req("CRON_SECRET"),
  sessionSecret: () => req("SESSION_SECRET"),
  gmailUser: () => req("GMAIL_USER"),
  gmailAppPassword: () => req("GMAIL_APP_PASSWORD").replace(/\s+/g, ""),
  alertEmail: () => opt("ALERT_EMAIL", opt("GMAIL_USER")),
  secUserAgent: () => `Anchorline Capital Pilot ${opt("SEC_CONTACT_EMAIL", opt("GMAIL_USER", "contact@example.com"))}`, // SEC format: "Company Name email"
  geminiApiKey: () => req("GEMINI_API_KEY"),
  dailyLlmBudgetUsd: () => Number(opt("DAILY_LLM_BUDGET_USD", "5")),
  publicUrl: () => opt("PUBLIC_URL", ""),
};
