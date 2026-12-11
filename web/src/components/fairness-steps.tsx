"use client";

import { motion } from "framer-motion";

const STEPS = [
  {
    n: "01",
    title: "Sealed at bet",
    body: "Your bet transaction draws the board with FHE.randEuint32. It exists only as a ciphertext handle on-chain.",
    color: "text-mint",
  },
  {
    n: "02",
    title: "Nobody holds the key",
    body: "The ACL grants the board to the game contract only. Not the player, not the house, not the keeper. Reveals are computed on ciphertext.",
    color: "text-gem",
  },
  {
    n: "03",
    title: "Published & attested",
    body: "96 blocks after settlement (reorg-safe), anyone can publish the board. Its decryption is checked on-chain against Zama KMS signatures.",
    color: "text-amber",
  },
];

export function FairnessSteps() {
  return (
    <ol className="mt-6 grid gap-4 md:grid-cols-3">
      {STEPS.map((s, i) => (
        <motion.li
          key={s.n}
          initial={{ opacity: 0, y: 14 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-40px" }}
          transition={{ delay: i * 0.12 }}
          className="card p-5"
        >
          <span className={`font-mono text-sm ${s.color}`}>{s.n}</span>
          <h3 className="mt-1 font-display text-lg">{s.title}</h3>
          <p className="mt-2 text-sm text-muted">{s.body}</p>
        </motion.li>
      ))}
    </ol>
  );
}
