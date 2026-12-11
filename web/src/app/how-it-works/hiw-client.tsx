"use client";

import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useState } from "react";

type HcuRow = { fn: string; variant: string; hcu: number; depth: number; gas: string };
type Hcu = { measuredAt: string; source: string; limits: { global: number; depth: number }; rows: HcuRow[] };

export function ArchitectureDiagram() {
  const reduce = useReducedMotion();
  const boxes = [
    { x: 10, y: 20, w: 200, h: 120, t: "Browser", l: ["guest burner / wallet", "Zama SDK (WASM worker)", "encrypt stake · decrypt result"] },
    { x: 260, y: 20, w: 200, h: 120, t: "Server (Vercel)", l: ["/api/onboard (Turnstile, caps)", "/api/relayer proxy", "/api/rounds index"] },
    { x: 510, y: 20, w: 220, h: 120, t: "Sepolia + FHEVM", l: ["BlindMines · NaiveMines", "cUSDTMock (ERC-7984)", "ACL · KMS verifier"] },
    { x: 260, y: 190, w: 200, h: 70, t: "Zama relayer / KMS", l: ["input proofs · decryptions"] },
    { x: 510, y: 190, w: 220, h: 70, t: "Keeper (GH Actions)", l: ["settle idle · publish · attest"] },
  ];
  const arrows = [
    "M210 80 L260 80",
    "M460 80 L510 80",
    "M110 140 C110 230 200 225 260 225",
    "M460 225 L510 225",
    "M620 190 L620 140",
  ];
  return (
    <svg viewBox="0 0 740 280" className="w-full" role="img" aria-label="Architecture: browser, server, Sepolia contracts, Zama relayer and keeper" data-tour="arch">
      {arrows.map((d, i) => (
        <g key={d}>
          <path d={d} stroke="rgba(255,255,255,0.15)" strokeWidth="1.5" fill="none" />
          {!reduce && (
            <motion.circle
              r="3"
              fill="#4FF3D2"
              initial={{ offsetDistance: "0%" }}
              animate={{ offsetDistance: "100%" }}
              transition={{ duration: 2.2, repeat: Infinity, delay: i * 0.4, ease: "linear" }}
              style={{ offsetPath: `path("${d}")` }}
            />
          )}
        </g>
      ))}
      {boxes.map((b) => (
        <g key={b.t}>
          <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="12" fill="#0E131B" stroke="rgba(79,243,210,0.25)" />
          <text x={b.x + 12} y={b.y + 24} fill="#4FF3D2" fontSize="14" fontFamily="var(--font-display)">
            {b.t}
          </text>
          {b.l.map((line, j) => (
            <text key={line} x={b.x + 12} y={b.y + 48 + j * 20} fill="#93A1B3" fontSize="12">
              {line}
            </text>
          ))}
        </g>
      ))}
    </svg>
  );
}

export function HcuTable() {
  const [h, setH] = useState<Hcu | null>();
  useEffect(() => {
    fetch("/proofs/hcu.json")
      .then((r) => (r.ok ? r.json() : null))
      .then(setH)
      .catch(() => setH(null));
  }, []);
  if (h === undefined) return <p className="text-muted">Loading…</p>;
  if (h === null) return <p className="text-muted">HCU report not published on this deployment (run <code>pnpm hcu</code>).</p>;
  const pct = (n: number, l: number) => `${((100 * n) / l).toFixed(1)}%`;
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Measured HCU per function" data-tour="hcu">
      <table className="w-full min-w-[640px] text-left text-sm">
        <caption className="pb-2 text-left text-xs text-muted">
          {h.source}, {new Date(h.measuredAt).toUTCString()}. Limits per tx: {h.limits.global.toLocaleString()} HCU global,{" "}
          {h.limits.depth.toLocaleString()} depth.
        </caption>
        <thead className="text-muted">
          <tr>
            <th className="py-1 pr-3 font-normal">Function</th>
            <th className="py-1 pr-3 font-normal">Variant</th>
            <th className="py-1 pr-3 text-right font-normal">HCU</th>
            <th className="py-1 pr-3 text-right font-normal">% global</th>
            <th className="py-1 pr-3 text-right font-normal">Depth</th>
            <th className="py-1 text-right font-normal">% depth</th>
          </tr>
        </thead>
        <tbody className="font-mono tabular">
          {h.rows.map((r, i) => (
            <tr key={i} className="border-t hairline">
              <td className="py-1.5 pr-3">{r.fn}</td>
              <td className="py-1.5 pr-3 font-sans text-muted">{r.variant}</td>
              <td className="py-1.5 pr-3 text-right">{r.hcu.toLocaleString()}</td>
              <td className="py-1.5 pr-3 text-right">{pct(r.hcu, h.limits.global)}</td>
              <td className="py-1.5 pr-3 text-right">{r.depth.toLocaleString()}</td>
              <td className="py-1.5 text-right">{pct(r.depth, h.limits.depth)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
