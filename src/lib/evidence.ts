// Pure helpers that tie an AI decision to the article text. No network, fully unit tested.

/** Strip HTML tags and entities from Alpaca article content, collapse whitespace. */
export function plainText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"').replace(/&mdash;|&ndash;/g, "-").replace(/&[a-z]+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * True only if the quote appears word for word in the article (ignoring case, curly quotes and spacing),
 * and is long enough to be real evidence. A made-up or paraphrased quote fails, and the trade is skipped.
 */
export function quoteFound(quote: string, ...texts: string[]): boolean {
  const q = norm(quote).replace(/^["']|["']$/g, "").replace(/\.\.\.$|…$/, "").trim();
  if (q.length < 20) return false;
  return texts.some((t) => norm(t || "").includes(q));
}
