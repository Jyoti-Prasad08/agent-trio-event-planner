import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "The Agent Trio — Deterministic Multi-Agent Event Planner",
  description:
    "Accessible multi-agent event planning with Mastermind DAG synthesis, Workhorse execution, Devil's Advocate firewall, and Track A deterministic fallback.",
};

export default function RootLayout({
  children,
}: {
  children: ReactNode;
}): React.JSX.Element {
  return (
    <html lang="en">
      <body>
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>

        <header className="site-header">
          <div className="container header-inner">
            <div>
              <p className="brand-eyebrow">Deterministic Multi-Agent Orchestrator</p>
              <h1 className="brand-title">The Agent Trio Event Planner</h1>
            </div>
            <p className="brand-tagline">
              Mastermind &middot; Workhorse &middot; Devil&apos;s Advocate + Track A Fallback
            </p>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="site-main">
          <div className="container">{children}</div>
        </main>

        <footer className="site-footer no-print">
          <div className="container footer-inner">
            <span>
              The Agent Trio &mdash; Zero-IO Deterministic Verifier &amp; Citation Firewall
            </span>
            <span>All budgets formatted in INR (en-IN)</span>
          </div>
        </footer>
      </body>
    </html>
  );
}
