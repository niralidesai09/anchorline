import { pulse, type Pulse } from "@/lib/live";
import { currentConfig } from "@/lib/db";
import { costSummary, rulesCheck } from "@/lib/dashboard";
import { currentRole } from "@/lib/session";
import { PulseCard } from "./live";
import { ThemeToggle } from "./theme";

export const dynamic = "force-dynamic";

/* The public front door. No sign-in, no balances: it says what the system is, what is live right now,
   which view holds what, how the pieces connect (the component map) and why it was worth building (the nine checks). */

const VIEWS = [
  {
    id: "karthik", name: "The Desk", who: "Karthik, investment head", tag: "Most detail",
    line: "The full trading desk: what is held, what was traded and why, and every limit in use.",
    items: ["Live holdings with stop-loss and target", "Live activity feed", "Every trade with a Why? drawer", "Decisions feed you can search", "Risk-limit meters", "Source trust scores", "Rules, emails and reports", "AI running cost and system health"],
  },
  {
    id: "family", name: "Family view", who: "One of the 14 families (sample: Family 3, 9%)", tag: "Plainest words",
    line: "Your family's share in dollars, what happened this week and what to expect tomorrow.",
    items: ["Your share and today's change", "Your share against the stock market", "Who owns the pilot (sample split)", "The week in three sentences", "The rules it cannot break"],
  },
  {
    id: "anand", name: "Owner view", who: "Mr Anand, owner", tag: "The verdict",
    line: "Is the pilot ahead of the S&P 500, and did every rule hold?",
    items: ["Points ahead of or behind the S&P 500", "Total value and gain or loss", "Live holdings", "Biggest win and biggest loss", "Rules-respected badge, checked live"],
  },
] as const;

type Kind = "person" | "code" | "ai" | "db" | "outside";
interface Cell { tag: string; title?: string; text: string; human?: boolean }
const STOPS = [
  { k: "Trigger", s: "What starts it" }, { k: "Input", s: "What goes in" }, { k: "Context", s: "What it knows" },
  { k: "Processing", s: "What happens" }, { k: "Output", s: "What comes out" },
];

function lanes(c: { buy: number; cap: number; open: number; hold: number; stop: number; target: number; age: number; loss: number }): { who: string; sub: string; kind: Kind; cells: (Cell | null)[] }[] {
  return [
    {
      who: "Karthik", sub: "Investment head", kind: "person", cells: [
        { tag: "Sends an email", text: "Writes in plain English, for example “No more than 5% per stock.”" },
        { tag: "Only his address", text: "Only Karthik's one allowed address, and only if Gmail's sender checks (SPF/DKIM) pass." },
        { tag: "Reads the report", text: "A pre-open email at 7:30 pm IST: trades, results and why it was quiet." },
        { tag: "Human decision", title: "Owns the rules", text: "He tightens or relaxes limits by email. He never has to pick a stock.", human: true },
        { tag: "Gets a reply", text: "What changed, rules v2 → v3, and how to undo it, within about a minute." },
      ],
    },
    {
      who: "Anchorline", sub: "Next.js on Vercel", kind: "code", cells: [
        { tag: "Every minute", text: "cron-job.org calls the system each minute; a GitHub Action is the backup." },
        { tag: "Reads the news", text: "Company news from Alpaca (Benzinga, wires) and SEC 8-K filings. Duplicates count once." },
        { tag: "Checks freshness", text: `News older than ${Math.round(c.age / 60)} hours is skipped before any AI is asked.` },
        { tag: "Risk gate", title: "Code, not AI", text: `About ${c.buy}% a buy, never over ${c.cap}% in one stock, at most ${c.open} open, safety stop at −${c.loss}% in a day, cash only.` },
        { tag: "Places paper orders", text: `Every buy carries a stop-loss (−${c.stop}%) and a target (+${c.target}%), and is sold within ${c.hold} trading days.` },
      ],
    },
    {
      who: "Gemini", sub: "Google's AI", kind: "ai", cells: [
        null, null,
        { tag: "Screens", text: "Is this specific company news with a real catalyst? Most items stop here." },
        { tag: "Debates", text: "A case for, a case against, and a judge that must quote the news word for word." },
        { tag: "Explains, never sizes", text: "It cannot place an order or pick a size. Code checks its quote against the article." },
      ],
    },
    {
      who: "Database", sub: "Neon Postgres", kind: "db", cells: [
        null,
        { tag: "News events", text: "Every item read, with its source, time and link." },
        { tag: "Decisions log", text: "Every item reviewed and the one-line reason it was skipped or bought." },
        { tag: "Rules, versioned", text: "Each change by email is a new version with who, when and what." },
        { tag: "Trades and trust", text: "Each trade's result against the S&P 500 moves that source's trust score." },
      ],
    },
    {
      who: "Alpaca", sub: "Broker, paper money", kind: "outside", cells: [
        null,
        { tag: "Prices and positions", text: "Live prices, the account and what it holds." },
        null,
        { tag: "Paper orders only", text: "A $100,000 practice account. No real money moves." },
        { tag: "Live holdings", text: "What the dashboards show as held right now." },
      ],
    },
    {
      who: "Gmail", sub: "The system's mailbox", kind: "outside", cells: [
        { tag: "Inbox, every minute", text: "New mail is read each run. Anyone but Karthik is ignored." },
        null, null, null,
        { tag: "Sends", text: "The 7:30 pm report and replies to Karthik. Bounces are flagged, never obeyed." },
      ],
    },
  ];
}

const JOURNEY = ["News lands", "Duplicates dropped", "Too old? Skip", "AI screen", "Case for and against", "Code risk gate", "Paper order", "Stop, target or day-limit exit", "Report and learn"];

export default async function Home() {
  const role = await currentRole();
  let p: Pulse | null = null;
  let version = 0;
  let c = { buy: 4.5, cap: 10, open: 12, hold: 2, stop: 2.5, target: 4, age: 180, loss: 3 };
  let rulesOk: boolean | null = null;
  let cost: { total: number; cap: number } | null = null;
  try {
    const [pu, cfg, rc, cs] = await Promise.all([pulse(), currentConfig(), rulesCheck().catch(() => null), costSummary(0).catch(() => null)]);
    p = pu; version = cfg.version;
    const k = cfg.config;
    c = { buy: k.buy_target_pct, cap: k.max_position_pct, open: k.max_open_positions, hold: k.max_hold_days, stop: k.stop_loss_pct, target: k.take_profit_pct, age: k.max_news_age_minutes, loss: k.daily_loss_limit_pct };
    rulesOk = rc ? rc.ok : null;
    cost = cs ? { total: cs.total, cap: cs.cap } : null;
  } catch { /* the page still explains itself if the database is unreachable */ }

  const CHECKS = [
    { group: "Kill switches", items: [
      { n: "01", t: "Problem real", e: "Hundreds of company news items arrive a day. No person can read them all and act within minutes." },
      { n: "02", t: "Workflow repeated", e: "The same loop every minute: read, screen, debate, check the limits, trade, exit." },
      { n: "03", t: "Input available", e: p ? `Free company news and SEC filings: ${p.news24.toLocaleString("en-US")} items read in the last 24 hours.` : "Free company news (Alpaca, Benzinga) and SEC 8-K filings." },
    ] },
    { group: "Sizing", items: [
      { n: "04", t: "Output valuable", e: "A paper trade with a stop-loss, a target and a one-line why, plus a report before every open." },
      { n: "05", t: "Impact measurable", e: "Every trade is compared with the S&P 500 over the same minutes. Source trust moves on that result." },
      { n: "08", t: "ROI worth it", e: cost ? `Free tiers for hosting, database and news. AI is capped at $${cost.cap.toFixed(0)} a day; $${cost.total.toFixed(2)} spent so far.` : "Free tiers for hosting, database and news; AI spend has a daily cap." },
    ] },
    { group: "Boundary", items: [
      { n: "06", t: "Failure risk OK", e: "Limits run in code, not in the AI. The AI cannot size or place an order. Paper money only.", badge: "The cut" },
      { n: "07", t: "Judgment protected", e: "Karthik sets the rules by authenticated email. Email can never loosen the hard limits.", badge: "Human gate" },
      { n: "09", t: "Owner clear", e: "Karthik owns the rules (versioned). Mr Anand sees whether every rule held." },
    ] },
  ];

  const L = lanes(c);
  const signIn = (id: string) => (role === "karthik" || role === id ? `/${id}` : `/login?need=${id}`);

  return (
    <div className="home">
      <header className="hnav">
        <a className="mark" href="/" aria-label="Anchorline home">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="12" cy="5" r="2.25" /><path d="M12 7.5V20M5 13a7 7 0 0 0 14 0M8.5 11h7" /></svg>
          Anchorline
        </a>
        <nav className="hlinks" aria-label="On this page">
          <a href="#live">Live now</a><a href="#views">What's where</a><a href="#map">How it works</a><a href="#checks">Nine checks</a>
        </nav>
        <details className="hmenu">
          <summary aria-label="Open the menu">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><path d="M4 7h16M4 12h16M4 17h16" /></svg>
            Menu
          </summary>
          <div className="hmenu-body">
            <span className="hm-k">On this page</span>
            <a href="#live">Live now</a><a href="#views">What's where</a><a href="#map">How it works</a><a href="#checks">Nine checks</a>
            <span className="hm-k">Open a view</span>
            {VIEWS.map((v) => <a key={v.id} href={signIn(v.id)}>{v.name} <small>{v.id === "karthik" ? "Karthik" : v.id === "family" ? "Sample family" : "Mr Anand"}</small></a>)}
          </div>
        </details>
        <ThemeToggle />
        <a className="btn btn-sm" href={role ? `/${role}` : "/login"}>{role ? "Open my view" : "Sign in"}</a>
      </header>

      <main>
        <section className="hhero" id="live">
          <div className="hhero-copy">
            <span className="kicker">Anchorline Capital · paper-money pilot · 14–18 Dec 2026</span>
            <h1>Company news in. Hard rules first. <em>Every trade explained.</em></h1>
            <p>An AI reads US company news every minute and suggests trades. Code enforces every limit, a $100,000 practice account places the orders, and each trade is judged against the S&amp;P 500. Pick a view below, or see how it works.</p>
            <div className="hcta">
              <a className="btn" href="#views">See what's where</a>
              <a className="btn btn-ghost" href="#map">How it works</a>
            </div>
            <ul className="hfacts">
              <li><b>{c.buy}%</b><span>about this much per buy</span></li>
              <li><b>{c.cap}%</b><span>most in one stock</span></li>
              <li><b>{c.hold} days</b><span>longest a trade is held</span></li>
              <li><b>v{version || "—"}</b><span>rules in force</span></li>
            </ul>
          </div>
          {p ? <PulseCard initial={p} /> : <aside className="pulse"><b>Live status is reconnecting.</b><span className="muted small">Trading keeps running on its own schedule.</span></aside>}
        </section>

        <section className="hsec" id="views">
          <div className="hsec-h"><span className="kicker">What's where</span><h2>Three views, one system. Each person sees what they need.</h2></div>
          <div className="views">
            {VIEWS.map((v, i) => (
              <article key={v.id} className={`view v-${v.id}`}>
                <div className="view-top"><span className="vnum">0{i + 1}</span><span className="tag">{v.tag}</span></div>
                <h3>{v.name}</h3>
                <span className="vwho">{v.who}</span>
                <p>{v.line}</p>
                <ul>{v.items.map((x) => <li key={x}>{x}</li>)}</ul>
                <a className="vgo" href={signIn(v.id)}>{role === "karthik" || role === v.id ? "Open" : "Sign in to open"} {v.name.toLowerCase().startsWith("the") ? v.name.slice(4) : v.name} →</a>
              </article>
            ))}
          </div>
          <p className="hnote">Also public: <a href="/api/health">system health</a> (OK or not OK for the database, broker, calendar, email and AI) and the <a href="https://github.com/niralidesai09/anchorline">code on GitHub</a>.</p>
        </section>

        <section className="hsec" id="map">
          <div className="hsec-h"><span className="kicker">Component map</span><h2>Who does what, from the first headline to the last sale.</h2>
            <p>Code enforces every limit, the AI suggests and explains, and Karthik owns the rules.</p></div>
          <div className="cmap" role="table" aria-label="Component map: who does what at each stop">
            <div className="cm-row cm-head" role="row">
              <span className="cm-who" role="columnheader">Who / stop</span>
              {STOPS.map((s, i) => <span key={s.k} className="cm-stop" role="columnheader"><i>{i + 1}</i><b>{s.k}</b><small>{s.s}</small></span>)}
            </div>
            {L.map((lane) => (
              <div key={lane.who} className={`cm-row k-${lane.kind}`} role="row">
                <div className="cm-who" role="rowheader"><span className={`cm-ico k-${lane.kind}`} aria-hidden />{lane.who}<small>{lane.sub}</small></div>
                {lane.cells.map((cell, i) => cell ? (
                  <div key={i} className={`cm-cell${cell.human ? " human" : ""}`} role="cell">
                    <span className="cm-tag"><em className="cm-col">{STOPS[i].k} · </em>{cell.tag}</span>
                    {cell.title ? <b>{cell.title}</b> : null}
                    <p>{cell.text}</p>
                  </div>
                ) : <div key={i} className="cm-cell empty" role="cell" aria-label="nothing at this stop"><i /></div>)}
              </div>
            ))}
          </div>
          <div className="cm-key" aria-label="Key">
            <span><i className="k-person" />A person</span><span><i className="k-code" />Code, hard limits</span><span><i className="k-ai" />AI (Gemini)</span>
            <span><i className="k-db" />Database</span><span><i className="k-outside" />Outside service</span><span><i className="k-human" />Human decision</span>
          </div>
          <div className="journey">
            <h3>The journey of one headline</h3>
            <ol>{JOURNEY.map((j, i) => <li key={j}><span>{String(i + 1).padStart(2, "0")}</span>{j}</li>)}</ol>
            <div className="journey-end"><b>Every trade has a why.</b><span>News link, the quote, the case for and against, and the result against the S&amp;P 500.</span></div>
          </div>
        </section>

        <section className="hsec" id="checks">
          <div className="hsec-h"><span className="kicker">Nine checks</span><h2>Why this was worth building, check by check.</h2>
            <p>The same nine checks used to decide which AI build goes first. Anchorline clears all nine.</p></div>
          <div className="checks">
            {CHECKS.map((g) => (
              <div key={g.group} className="ck-row">
                <span className="ck-group">{g.group}</span>
                {g.items.map((it) => (
                  <div key={it.n} className={`ck${"badge" in it && it.badge === "The cut" ? " cut" : ""}${"badge" in it && it.badge === "Human gate" ? " gate" : ""}`}>
                    <div className="ck-h"><b>{it.n} {it.t}</b><span className="yes">Yes</span>{"badge" in it && it.badge ? <span className="ck-badge">{it.badge}</span> : null}</div>
                    <p>{it.e}</p>
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className={`hverdict ${rulesOk === false ? "bad" : ""}`}>
            <b>Verdict: built, live and trading paper money.</b>
            <span>{rulesOk === null ? "The live rules check is reconnecting." : rulesOk ? "Checked live against the broker just now: every hard rule is holding." : "The live rules check found an issue. Mr Anand's view shows which one."}</span>
          </div>
        </section>
      </main>

      <footer className="hfoot">Paper money only, on Alpaca. Money in US dollars; times in India Standard Time. Nothing here is investment advice.</footer>
    </div>
  );
}
