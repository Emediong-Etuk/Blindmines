"use client";

import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef } from "react";

export type TileState = "sealed" | "selected" | "pending" | "safe" | "mine" | "batch-hit" | "dim-safe" | "dim-mine";

/** One cheap canvas of scrolling hex glyphs behind the glass tiles: the "encrypted" texture. */
function CipherNoise() {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      c.width = c.clientWidth * dpr;
      c.height = c.clientHeight * dpr;
    };
    resize();
    const glyphs = "0123456789abcdef";
    let raf = 0;
    let last = 0;
    let offset = 0;
    const draw = (t: number) => {
      if (t - last > 110) {
        last = t;
        offset += 1;
        ctx.clearRect(0, 0, c.width, c.height);
        const size = 11 * dpr;
        ctx.font = `${size}px "JetBrains Mono Variable", monospace`;
        for (let y = 0; y < c.height; y += size * 1.25) {
          for (let x = 0; x < c.width; x += size * 0.8) {
            const n = Math.sin((x * 12.9898 + (y + offset * 7) * 78.233) * 0.001) * 43758.5453;
            const r = n - Math.floor(n);
            ctx.fillStyle = `rgba(79,243,210,${0.03 + r * 0.09})`;
            ctx.fillText(glyphs[Math.floor(r * 16)], x, y);
          }
        }
      }
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [reduce]);
  return <canvas ref={ref} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full rounded-2xl" />;
}

function Gem() {
  return (
    <svg viewBox="0 0 24 24" className="h-1/2 w-1/2" aria-hidden>
      <path d="M6 3h12l4 6-10 12L2 9z" fill="#B7FF5A" fillOpacity="0.9" />
      <path d="M2 9h20M9 3l3 6 3-6M12 9v12" stroke="#07090D" strokeOpacity="0.35" strokeWidth="1" fill="none" />
    </svg>
  );
}
function Mine() {
  return (
    <svg viewBox="0 0 24 24" className="h-1/2 w-1/2" aria-hidden>
      <circle cx="12" cy="12" r="6" fill="#FF4D5E" />
      {[0, 45, 90, 135].map((a) => (
        <rect key={a} x="11.2" y="2.5" width="1.6" height="19" rx="0.8" fill="#FF4D5E" transform={`rotate(${a} 12 12)`} />
      ))}
      <circle cx="10" cy="10" r="1.6" fill="#fff" fillOpacity="0.6" />
    </svg>
  );
}

const LABEL: Record<TileState, string> = {
  sealed: "sealed",
  selected: "selected",
  pending: "revealing",
  safe: "safe",
  mine: "mine",
  "batch-hit": "in a batch that hit a mine",
  "dim-safe": "safe (published board)",
  "dim-mine": "mine (published board)",
};

export function Board({
  states,
  onToggle,
  disabled,
  pingKey,
  compact = false,
}: {
  states: TileState[];
  onToggle?: (i: number) => void;
  disabled?: boolean;
  pingKey?: number;
  compact?: boolean;
}) {
  const reduce = useReducedMotion();
  return (
    <div
      className={`relative mx-auto grid aspect-square w-full grid-cols-5 gap-1.5 rounded-2xl border hairline bg-surface p-2 sm:gap-2 sm:p-3 ${
        compact ? "max-w-[220px]" : "max-w-[460px]"
      }`}
      role="group"
      aria-label="Mines board, 5 by 5"
    >
      <CipherNoise />
      {states.map((s, i) => {
        const interactive = !!onToggle && !disabled && (s === "sealed" || s === "selected");
        const revealed = s === "safe" || s === "mine" || s === "dim-safe" || s === "dim-mine";
        return (
          <motion.button
            key={i}
            type="button"
            aria-label={`Tile ${i + 1} (row ${Math.floor(i / 5) + 1}, column ${(i % 5) + 1}): ${LABEL[s]}`}
            aria-pressed={interactive ? s === "selected" : undefined}
            disabled={!interactive}
            onClick={() => interactive && onToggle?.(i)}
            initial={false}
            animate={
              revealed && !reduce
                ? { rotateY: [90, 0], scale: s === "mine" ? [1, 1.08, 1] : 1 }
                : { rotateY: 0, scale: s === "selected" ? 0.94 : 1 }
            }
            transition={{ duration: 0.35, delay: revealed ? (i % 5) * 0.03 + Math.floor(i / 5) * 0.03 : 0 }}
            className={`relative z-10 grid place-items-center overflow-hidden rounded-lg border text-xs transition-colors ${
              s === "sealed"
                ? "border-white/[0.12] bg-[#0b1017]/70 hover:border-mint/50 hover:bg-mint/[0.06]"
                : s === "selected"
                  ? "border-mint bg-mint/15 shadow-[0_0_18px_rgba(79,243,210,0.25)]"
                  : s === "pending"
                    ? "border-mint/60 bg-mint/10"
                    : s === "safe"
                      ? "border-gem/50 bg-gem/10"
                      : s === "mine"
                        ? "border-coral/60 bg-coral/15"
                        : s === "batch-hit"
                          ? "border-coral/40 bg-coral/[0.07]"
                          : s === "dim-safe"
                            ? "border-white/5 bg-white/[0.04] opacity-60"
                            : "border-coral/30 bg-coral/[0.08] opacity-80"
            } ${interactive ? "cursor-pointer" : "cursor-default"}`}
          >
            {(s === "safe" || s === "dim-safe") && <Gem />}
            {(s === "mine" || s === "dim-mine") && <Mine />}
            {s === "batch-hit" && <span className="font-mono text-coral">?</span>}
            {(s === "pending" || (s === "safe" && pingKey)) && !reduce && (
              <span key={pingKey} className="absolute inset-0 m-auto h-1/2 w-1/2 animate-ping-slow rounded-full border-2 border-mint" />
            )}
          </motion.button>
        );
      })}
    </div>
  );
}

/** Build tile states from what is known. */
export function tileStates(opts: {
  opened: number;
  selected?: number;
  pending?: number;
  board?: number; // published/attested clear board
  lastBatch?: number;
  lastHit?: boolean;
  alive?: boolean;
}): TileState[] {
  return Array.from({ length: 25 }, (_, i) => {
    const bit = 1 << i;
    if (opts.board !== undefined) {
      const isMine = (opts.board & bit) !== 0;
      if (opts.opened & bit) return isMine ? "mine" : "safe";
      return isMine ? "dim-mine" : "dim-safe";
    }
    if (opts.pending && opts.pending & bit) return "pending";
    if (opts.opened & bit) {
      // A multi-tile batch that hit a mine: we know a mine is somewhere in it, not which tile.
      if (opts.lastBatch && opts.lastBatch & bit && opts.lastHit) {
        return (opts.lastBatch & (opts.lastBatch - 1)) === 0 ? "mine" : "batch-hit";
      }
      return "safe";
    }
    if (opts.selected && opts.selected & bit) return "selected";
    return "sealed";
  });
}
