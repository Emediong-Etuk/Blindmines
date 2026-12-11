"use client";

import { useEffect, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { Board, type TileState } from "./board";

/** Decorative demo board: tiles get "revealed" one by one, then the published board flips. Not a real round. */
export function HeroBoard() {
  const reduce = useReducedMotion();
  const [states, setStates] = useState<TileState[]>(Array(25).fill("sealed"));
  const [ping, setPing] = useState(0);
  useEffect(() => {
    if (reduce) return;
    let t = 0;
    let board = 0;
    let order: number[] = [];
    const reset = () => {
      board = 0;
      for (let i = 0; i < 25; i++) if (Math.random() < 0.25) board |= 1 << i;
      order = Array.from({ length: 25 }, (_, i) => i).sort(() => Math.random() - 0.5);
      t = 0;
      setStates(Array(25).fill("sealed"));
    };
    reset();
    const id = setInterval(() => {
      t++;
      if (t <= 7) {
        const i = order[t - 1];
        const mine = (board >> i) & 1;
        setStates((s) => s.map((x, j) => (j === i ? (mine ? "mine" : "safe") : x)));
        setPing((p) => p + 1);
        if (mine) t = 7;
      } else if (t === 9) {
        setStates((s) => s.map((x, j) => (x === "sealed" ? (((board >> j) & 1) ? "dim-mine" : "dim-safe") : x)));
      } else if (t > 13) reset();
    }, 900);
    return () => clearInterval(id);
  }, [reduce]);
  return (
    <div aria-hidden className="pointer-events-none">
      <Board states={states} pingKey={ping} />
    </div>
  );
}
