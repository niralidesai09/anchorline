"use client";

/** Light / dark switch. The server reads the same cookie, so the chosen theme is drawn on first paint with no flash.
 *  The label and icon are swapped by CSS from <html data-theme>, so server and client markup always match. */
export function ThemeToggle({ className = "" }: { className?: string }) {
  const flip = () => {
    const root = document.documentElement;
    const next = root.dataset.theme === "light" ? "dark" : "light";
    root.dataset.theme = next;
    root.style.colorScheme = next;
    document.cookie = `theme=${next}; path=/; max-age=31536000; samesite=lax`;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "light" ? "#f4f6f9" : "#090d12");
  };
  return (
    <button type="button" className={`theme-btn ${className}`} onClick={flip} aria-label="Switch between light and dark theme">
      <svg className="ico-sun" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
        <circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
      <svg className="ico-moon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z" />
      </svg>
      <span className="theme-label"><span className="to-light">Light theme</span><span className="to-dark">Dark theme</span></span>
    </button>
  );
}
