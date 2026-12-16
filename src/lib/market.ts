import { alpaca, type AlpacaCalendarDay } from "./alpaca";

/** The pilot's test window (US trading days). */
export const PILOT_START = process.env.PILOT_START || "2026-12-14";
export const PILOT_END = process.env.PILOT_END || "2026-12-18";

export function etParts(d: Date) {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false, weekday: "short",
  });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  const hour = Number(p.hour) % 24;
  return { date: `${p.year}-${p.month}-${p.day}`, hour, minute: Number(p.minute), weekday: p.weekday };
}

export function istString(d: Date) {
  return d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
}

let calCache: { at: number; days: AlpacaCalendarDay[] } | null = null;

/** Trading days from a week before the pilot to a week after, via Alpaca's calendar (handles holidays). */
export async function tradingDays(): Promise<AlpacaCalendarDay[]> {
  if (calCache && Date.now() - calCache.at < 6 * 3600_000) return calCache.days;
  const start = new Date(new Date(PILOT_START).getTime() - 10 * 86400_000).toISOString().slice(0, 10);
  const end = new Date(new Date(PILOT_END).getTime() + 10 * 86400_000).toISOString().slice(0, 10);
  const days = await alpaca.calendar(start, end);
  calCache = { at: Date.now(), days };
  return days;
}

export function dayIndex(days: AlpacaCalendarDay[], date: string): number {
  return days.findIndex((d) => d.date === date);
}

/** Convert "HH:MM" on a calendar date (ET) to a Date. */
function etDateTime(date: string, hhmm: string): Date {
  // Find the UTC offset for that ET date by probing noon UTC.
  const probe = new Date(`${date}T12:00:00Z`);
  const etHour = etParts(probe).hour;
  const offset = 12 - etHour; // hours ET is behind UTC (4 or 5)
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), h + offset, m));
}

export interface MarketState {
  now: Date;
  etDate: string;
  isTradingDay: boolean;
  marketOpen: boolean;
  openAt: Date | null;
  closeAt: Date | null;
  minutesSinceOpen: number;
  minutesToClose: number;
  todayIndex: number;
  isFinalSession: boolean;
  inPilot: boolean;
  pilotOver: boolean;
  nextOpen: Date;
  /** Close of the previous trading day: news after it is "overnight" news the market has not traded on yet. */
  prevCloseAt: Date | null;
  /** The US session decisions belong to: today while it is open or still to come, otherwise the next one. */
  sessionDate: string;
  /** Pilot sessions not yet finished, counting today's if it has not closed. */
  sessionsLeft: number;
  /** Number of US sessions in the pilot window (5 for 14-18 Dec). */
  pilotTotal: number;
}

/**
 * When the market could first act on a piece of news. News from after the previous close counts
 * from today's open (the market had no chance to react yet); anything older counts from when it came out.
 */
export function effectivePublished(published: Date, ms: Pick<MarketState, "openAt" | "prevCloseAt">): Date {
  if (ms.openAt && published < ms.openAt && (!ms.prevCloseAt || published >= ms.prevCloseAt)) return ms.openAt;
  return published;
}

export async function marketState(now = new Date()): Promise<MarketState> {
  const [clock, days] = await Promise.all([alpaca.clock(), tradingDays()]);
  const etDate = etParts(now).date;
  const today = days.find((d) => d.date === etDate);
  const openAt = today ? etDateTime(today.date, today.open) : null;
  const closeAt = today ? etDateTime(today.date, today.close) : null;
  const pilotDays = days.filter((d) => d.date >= PILOT_START && d.date <= PILOT_END);
  const finalDay = pilotDays[pilotDays.length - 1]?.date;
  const prev = days.filter((d) => d.date < etDate).at(-1);
  const prevCloseAt = prev ? etDateTime(prev.date, prev.close) : null;
  const beforeClose = !!today && !!closeAt && now < closeAt;
  const sessionDate = beforeClose ? etDate : etParts(new Date(clock.next_open)).date;
  const sessionsLeft = pilotDays.filter((d) => d.date > etDate || (d.date === etDate && beforeClose)).length;
  return {
    now,
    etDate,
    isTradingDay: !!today,
    marketOpen: clock.is_open,
    openAt,
    closeAt,
    minutesSinceOpen: openAt ? Math.floor((now.getTime() - openAt.getTime()) / 60000) : -1,
    minutesToClose: closeAt ? Math.floor((closeAt.getTime() - now.getTime()) / 60000) : -1,
    todayIndex: dayIndex(days, etDate),
    isFinalSession: etDate === finalDay,
    inPilot: etDate >= PILOT_START && etDate <= PILOT_END,
    pilotOver: etDate > PILOT_END,
    nextOpen: new Date(clock.next_open),
    prevCloseAt,
    sessionDate,
    sessionsLeft,
    pilotTotal: pilotDays.length,
  };
}
