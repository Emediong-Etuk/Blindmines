"use client";

import { useEffect, useState } from "react";
import { BlindMinesAbi, LEVELS, LEVEL_NAMES, Level, wilson } from "@blind-mines/shared";
import { ADDRESSES } from "@/lib/config";

type S = { rounds: bigint; tiles: bigint; mines: bigint; wins: bigint; revealedTiles: bigint; revealedMines: bigint };

/** Live, plaintext stats straight from the contract (updated only by attestBoard, i.e. KMS-verified boards). */
export function LiveStats({ compact = false }: { compact?: boolean }) {
  const [data, setData] = useState<{ played: bigint; stats: S[] }>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const game = ADDRESSES.blindMines;
    if (!game) return;
    // The RPC client (viem) is fetched after first paint: this section sits below the fold.
    import("@/lib/chain")
      .then(({ publicClient }) => {
        const pc = publicClient();
        return Promise.all([
          pc.readContract({ address: game, abi: BlindMinesAbi, functionName: "nextRoundId" }),
          ...[0, 1, 2].map((l) => pc.readContract({ address: game, abi: BlindMinesAbi, functionName: "stats", args: [l] })),
        ]);
      })
      .then(([next, ...stats]) => setData({ played: (next as bigint) - 1n, stats: stats as S[] }))
      .catch(() => setError(true));
  }, []);

  if (!ADDRESSES.blindMines) return <p className="text-sm text-muted">Live stats appear once the contracts are deployed.</p>;
  if (error) return <p className="text-sm text-muted">Could not reach the RPC for live stats. Refresh to retry.</p>;
  const attested = data?.stats.reduce((a, s) => a + s.rounds, 0n);
  return (
    <div className="grid gap-4" data-tour="verify-stats">
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Rounds played" value={data ? data.played.toString() : "…"} />
        <Stat label="Boards attested (KMS-verified)" value={attested !== undefined ? attested.toString() : "…"} />
      </div>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Mine rates per level">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Observed vs advertised mine rate per level</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">Level</th>
              <th className="py-1 pr-3 font-normal">Advertised p</th>
              <th className="py-1 pr-3 font-normal">Observed (all tiles)</th>
              {!compact && <th className="py-1 pr-3 font-normal">95% CI</th>}
              <th className="py-1 font-normal">Boards</th>
            </tr>
          </thead>
          <tbody className="font-mono tabular">
            {[Level.CALM, Level.CLASSIC, Level.WILD].map((l) => {
              const s = data?.stats[l];
              const n = Number(s?.tiles ?? 0n);
              const k = Number(s?.mines ?? 0n);
              const ci = n ? wilson(k, n) : undefined;
              const inside = ci && LEVELS[l].p >= ci.lo && LEVELS[l].p <= ci.hi;
              return (
                <tr key={l} className="border-t hairline">
                  <td className="py-1.5 pr-3 font-sans">{LEVEL_NAMES[l]}</td>
                  <td className="py-1.5 pr-3">{LEVELS[l].p.toFixed(4)}</td>
                  <td className={`py-1.5 pr-3 ${ci ? (inside ? "text-gem" : "text-amber") : "text-muted"}`}>
                    {n ? (k / n).toFixed(4) : "—"}
                  </td>
                  {!compact && <td className="py-1.5 pr-3 text-muted">{ci ? `[${ci.lo.toFixed(4)}, ${ci.hi.toFixed(4)}]` : "—"}</td>}
                  <td className="py-1.5">{s ? s.rounds.toString() : "…"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border hairline bg-surface-2/50 p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="font-mono text-2xl tabular">{value}</p>
    </div>
  );
}
