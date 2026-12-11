"use client";

import type { Driver } from "driver.js";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Cross-page tour on driver.js. Progress lives in localStorage ("bm:tour"), so it survives navigation and reloads.
 * The tour never sends a transaction by itself: the Quick-round step asks for consent and the player clicks.
 */
type Step = { path: string; el?: string; title: string; body: string };
type Kind = "judge" | "full";

const JUDGE: Step[] = [
  { path: "/", el: "[data-tour=play-guest]", title: "Play instantly", body: "One click creates a testnet guest wallet. We fund it with Sepolia ETH and 1,000 test cUSDT. No extension, no faucet." },
  { path: "/play", el: "[data-tour=risk]", title: "Risk levels & odds", body: "Each tile hides a mine with probability 1/8, 1/4 or 1/2. Multipliers pay 99% RTP at every step." },
  { path: "/play", el: "[data-tour=stake]", title: "Your stake is encrypted", body: "The amount is encrypted in your browser (FHE) before it leaves. On-chain it is a ciphertext handle." },
  { path: "/play", el: "[data-tour=mode]", title: "Quick round", body: "Quick mode bets, reveals your tiles and settles in a single transaction. Want to play a real 1-cUSDT Quick round on Sepolia? Pick tiles and press Play — you stay in control." },
  { path: "/play", el: "[data-tour=timeline]", title: "Round timeline", body: "Bet → board sealed → reveal → settled → board published 96 blocks later (reorg-safe) → attested with a KMS proof." },
  { path: "/play", el: "[data-tour=cashout]", title: "Cash out or hit a mine", body: "Your payout is decrypted only for you. A mine hit settles automatically. The house can't see your board either." },
  { path: "/verify", el: "[data-tour=verify-table]", title: "Verify every round", body: "This page re-checks each round in your browser: sealed board, no ACL leaks, publication delay, KMS proof, payout." },
  { path: "/lab", el: "[data-tour=lab-cards]", title: "Exploit Lab", body: "The same game written naively loses money to a 0.000001-cUSDT wallet (ERC-7984 silent zero). Blind Mines doesn't." },
  { path: "/videos", el: "[data-tour=videos]", title: "Videos & contracts", body: "The pitch and the technical walkthrough. Contract addresses with Etherscan links are in the footer." },
];

const FULL: Step[] = [
  ...JUDGE.slice(0, 7),
  { path: "/verify", el: "[data-tour=verify-stats]", title: "Fairness statistics", body: "Observed mine rates per level, with 95% Wilson intervals against the advertised odds." },
  JUDGE[7],
  { path: "/how-it-works", el: "[data-tour=arch]", title: "How it works", body: "Architecture, the round state machine, ACL rules and the measured HCU cost of every function." },
  { path: "/how-it-works", el: "[data-tour=hcu]", title: "Measured HCU", body: "Per-transaction FHE cost vs Zama's limits (20M global, 5M depth), measured, not estimated." },
  JUDGE[8],
];

const KEY = "bm:tour";
type Saved = { kind: Kind; i: number } | null;
const read = (): Saved => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
};
const write = (s: Saved) => (s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY));
const EVT = "bm:tour";

export function startTour(kind: Kind = "judge") {
  write({ kind, i: 0 });
  localStorage.setItem("bm:tour-seen", "1");
  window.dispatchEvent(new Event(EVT));
}

export function TourRunner() {
  const path = usePathname();
  const router = useRouter();
  const d = useRef<Driver | null>(null);

  useEffect(() => {
    // Auto-start on the first visit to the landing page.
    if (path === "/" && !localStorage.getItem("bm:tour-seen") && !navigator.webdriver) {
      const t = setTimeout(() => startTour("judge"), 1200);
      return () => clearTimeout(t);
    }
  }, [path]);

  useEffect(() => {
    const run = () => {
      const s = read();
      d.current?.destroy();
      if (!s) return;
      const steps = s.kind === "judge" ? JUDGE : FULL;
      const step = steps[s.i];
      if (!step) return write(null);
      if (step.path !== path) {
        router.push(step.path);
        return;
      }
      const go = (delta: number) => {
        const next = s.i + delta;
        if (next < 0) return;
        if (next >= steps.length) {
          write(null);
          d.current?.destroy();
          return;
        }
        write({ kind: s.kind, i: next });
        d.current?.destroy();
        window.dispatchEvent(new Event(EVT));
      };
      // Wait for the element (client components may still be mounting).
      let tries = 0;
      const attempt = async () => {
        const el = step.el ? document.querySelector(step.el) : null;
        if (step.el && !el && tries++ < 20) return void setTimeout(() => void attempt(), 150);
        // One driver per step (steps span pages), so use highlight(), not drive(): drive() treats a one-step tour as
        // its last step ("Done", Back disabled). In highlight mode the buttons must be set on the popover itself.
        const buttons = {
          showButtons: ["next", "previous", "close"] as ("next" | "previous" | "close")[],
          disableButtons: (s.i === 0 ? ["previous"] : []) as "previous"[],
          showProgress: true,
          progressText: `${s.i + 1} / ${steps.length}`,
          nextBtnText: s.i === steps.length - 1 ? "Done" : "Next →",
          prevBtnText: "← Back",
          onNextClick: () => go(1),
          onPrevClick: () => go(-1),
          onCloseClick: () => {
            write(null);
            d.current?.destroy();
          },
        };
        const { driver } = await import("./tour-driver");
        if (read()?.i !== s.i) return; // the step changed while driver.js was loading
        d.current?.destroy();
        d.current = driver({
          popoverClass: "bm-tour",
          allowKeyboardControl: true,
          overlayOpacity: 0.65,
          stagePadding: 6,
          stageRadius: 12,
          ...buttons,
        });
        d.current.highlight({ element: el ?? undefined, popover: { title: step.title, description: step.body, ...buttons } });
      };
      void attempt();
    };
    run();
    window.addEventListener(EVT, run);
    return () => {
      window.removeEventListener(EVT, run);
      d.current?.destroy();
    };
  }, [path, router]);

  return null;
}
