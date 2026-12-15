import { Icon } from "../ui";

export const dynamic = "force-dynamic";

const VIEWS = [
  { role: "karthik", title: "Karthik, investment head", text: "Every trade and the news behind it, how far each source is trusted, rule changes and the running cost." },
  { role: "family", title: "A family's view", text: "One family's share of the pilot in plain words. Shown for a sample family." },
  { role: "anand", title: "Mr Anand, owner", text: "The whole portfolio against the S&P 500, the best and worst trade, and whether every rule held." },
];

export default async function Login({ searchParams }: { searchParams: Promise<{ need?: string }> }) {
  const { need } = await searchParams;
  return (
    <main className="login">
      <div className="login-card">
        <span className="mark" style={{ color: "var(--text)" }}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinecap="round" aria-hidden>
            <circle cx="12" cy="5" r="2.25" /><path d="M12 7.5V20M5 13a7 7 0 0 0 14 0M8.5 11h7" />
          </svg>
          Anchorline Capital
        </span>
        <h1>A news-driven trading pilot, on paper money.</h1>
        <p className="sub">It buys US shares only on specific company news, sells within three trading days and never breaks a hard rule. Choose whose view to open.</p>
        {need ? <p className="need">That page belongs to a different view. Pick one below.</p> : null}
        <nav className="panel" aria-label="Choose a view">
          {VIEWS.map((v, i) => (
            <a key={v.role} className="choice" href={`/api/auth?role=${v.role}`} style={i ? { borderTop: "1px solid var(--line)" } : undefined}>
              <div><b>{v.title}</b><span>{v.text}</span></div>
              <Icon name="arrow" size={18} />
            </a>
          ))}
        </nav>
        <p className="note">Demo access for the pilot review: one click signs you in to that view only. Paper money; nothing here is investment advice.</p>
      </div>
    </main>
  );
}
