"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { AccountChip } from "./account-chip";
import { startTour } from "./tour";

const NAV = [
  { href: "/play", label: "Play" },
  { href: "/verify", label: "Verify" },
  { href: "/lab", label: "Exploit Lab" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/videos", label: "Videos" },
];

export function SiteHeader() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-40 border-b hairline bg-bg/80 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-display text-lg font-semibold" data-tour="home">
          <Logo />
          <span>Blind&nbsp;Mines</span>
        </Link>
        <nav aria-label="Main" className="ml-4 hidden items-center gap-1 md:flex">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              data-tour={`nav-${n.href.slice(1)}`}
              aria-current={path?.startsWith(n.href) ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                path?.startsWith(n.href) ? "bg-surface-2 text-ink" : "text-muted hover:text-ink"
              }`}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => startTour("judge")}
            className="hidden rounded-md border hairline px-3 py-1.5 text-sm text-mint hover:bg-surface-2 sm:block"
          >
            Take the tour
          </button>
          <AccountChip />
          <button
            type="button"
            className="rounded-md p-2 text-muted md:hidden"
            aria-label="Menu"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
              <path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>
      {open && (
        <nav aria-label="Mobile" className="border-t hairline px-4 py-2 md:hidden">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} onClick={() => setOpen(false)} className="block py-2 text-sm text-ink">
              {n.label}
            </Link>
          ))}
          <button type="button" onClick={() => startTour("judge")} className="block py-2 text-sm text-mint">
            Take the tour
          </button>
        </nav>
      )}
    </header>
  );
}

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <rect x="2" y="2" width="20" height="20" rx="5" fill="none" stroke="#4FF3D2" strokeWidth="1.5" />
      <circle cx="12" cy="12" r="3.2" fill="#4FF3D2" />
      <circle cx="12" cy="12" r="7" fill="none" stroke="#4FF3D2" strokeOpacity="0.35" strokeWidth="1" />
    </svg>
  );
}
