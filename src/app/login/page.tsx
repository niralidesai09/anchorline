export const dynamic = "force-dynamic";

const VIEWS = [
  { role: "karthik", title: "Karthik — investment head", text: "Every trade and its reason, news sources and how much they are trusted, rule changes, and the daily running cost." },
  { role: "family", title: "Family point of contact", text: "One family's share of the portfolio, in plain words. Shown for a sample family." },
  { role: "anand", title: "Mr Anand — owner", text: "How the whole portfolio is doing, compared with the S&P 500." },
];

export default async function Login({ searchParams }: { searchParams: Promise<{ need?: string }> }) {
  const { need } = await searchParams;
  return (
    <main className="wrap">
      <div className="loginbox">
        <div className="brand">Anchorline · News pilot</div>
        <p className="lede" style={{ marginTop: 12 }}>Choose a view.</p>
        {need ? <p className="small muted">That page needs a different view. Pick one below.</p> : null}
        {VIEWS.map((v) => (
          <a key={v.role} className="loginbtn" href={`/api/auth?role=${v.role}`}>
            <b>{v.title}</b>
            <span className="muted small">{v.text}</span>
          </a>
        ))}
        <p className="note">Demo access for the pilot review: one click signs you in to that view only. Paper money; nothing here is investment advice.</p>
      </div>
    </main>
  );
}
