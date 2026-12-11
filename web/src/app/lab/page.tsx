import type { Metadata } from "next";
import { LabClient } from "./lab-client";

export const metadata: Metadata = { title: "Exploit Lab" };

export default function LabPage() {
  return (
    <div className="space-y-6">
      <header>
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-coral">Exploit Lab</p>
        <h1 className="mt-1 font-display text-3xl">NaiveMines vs BlindMines</h1>
        <p className="mt-2 max-w-3xl text-muted">
          NaiveMines is the same game written the way most Solidity developers would. It is{" "}
          <b className="text-coral">intentionally vulnerable</b> and deployed only to show the failure. Both contracts share
          every line of game logic. They differ only in how money moves.
        </p>
      </header>
      <LabClient />
    </div>
  );
}
