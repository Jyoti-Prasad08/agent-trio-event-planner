import type { Metadata } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "The Agent Trio — Deterministic Multi-Agent Event Planner",
  description:
    "Accessible multi-agent event planning with Mastermind DAG synthesis, Workhorse execution, Devil's Advocate firewall, and Track A deterministic fallback.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>): Promise<React.JSX.Element> {
  // Read forwarded request headers so Next.js renders dynamically and attaches the per-request CSP nonce.
  await headers();
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900">
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>

        <header className="border-b border-slate-300 bg-white py-5">
          <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-4">
            <div>
              <p className="m-0 mb-0.5 text-xs font-bold tracking-wider text-blue-700 uppercase">
                Deterministic Multi-Agent Orchestrator
              </p>
              <h1 className="m-0 text-2xl leading-tight font-bold text-slate-900">
                The Agent Trio Event Planner
              </h1>
            </div>
            <p className="m-0 text-sm font-medium text-slate-600">
              Mastermind &middot; Workhorse &middot; Devil&apos;s Advocate + Track A Fallback
            </p>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="pt-6 pb-12 focus:outline-none">
          <div className="mx-auto max-w-[1200px] px-4">{children}</div>
        </main>

        <footer className="no-print border-t border-slate-300 bg-white py-4 text-sm text-slate-600">
          <div className="mx-auto flex max-w-[1200px] flex-wrap justify-between gap-2 px-4">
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
