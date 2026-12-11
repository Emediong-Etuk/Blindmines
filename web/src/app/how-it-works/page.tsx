import type { Metadata } from "next";
import { LEVELS, LEVEL_NAMES, Level, multQ16, multToNumber } from "@blind-mines/shared";
import { Video } from "@/components/video";
import { TECH_VIDEO_URL } from "@/lib/config";
import { ArchitectureDiagram, HcuTable } from "./hiw-client";

export const metadata: Metadata = { title: "How it works" };

const ACL = [
  ["board (euint32)", "game contract only", "anyone, after publishBoard (≥ 96 blocks after settle)"],
  ["stake (euint64)", "game, player", "—"],
  ["alive / lastHit (ebool)", "game, player", "—"],
  ["payout (euint64)", "game, player; token (transient, for the transfer)", "—"],
  ["lastError (euint8)", "game, player", "—"],
  ["locked (euint64)", "game only", "—"],
  ["pool (euint64)", "game, owner", "—"],
];

const STATES = [
  ["ACTIVE", "play()", "board sealed, stake pulled from msg.sender, max win reserved"],
  ["ACTIVE", "reveal(tiles)", "hit = (board & tiles) ≠ 0, alive &= !hit (constant cost)"],
  ["SETTLED", "settle()", "payout = alive ? stake·m : 0; always transferred; escrow released"],
  ["PUBLISHED", "publishBoard()", "only after settledBlock + 96 (reorg-safe); board made publicly decryptable"],
  ["ATTESTED", "attestBoard(clear, proof)", "FHE.checkSignatures on [board]; outcome recomputed; stats updated"],
];

const THREATS = [
  ["Free bets (silent zero)", "account on `sent`, never `requested`"],
  ["Silent overflow", "clamp to 100 cUSDT before FHE.mul"],
  ["Phantom payouts", "reserve max net win at bet time; refund uncovered bets"],
  ["Board peeking", "board ACL = game only; CI grep; /verify reads every ACL grant"],
  ["Reorg reveal", "96-block publication delay"],
  ["Forged attestation", "KMS signatures bound to the board handle; status gate"],
  ["Side channels", "same transfers, gas and HCU for accepted and refunded bets"],
  ["Owner rug", "withdraw capped by the free pool; no setters, no proxy"],
];

export default function HowItWorks() {
  return (
    <div className="space-y-14">
      <header>
        <h1 className="font-display text-3xl">How it works</h1>
        <p className="mt-2 max-w-3xl text-muted">
          Every board is a 25-bit encrypted value created with <code className="font-mono">FHE.randEuint32</code> inside your bet
          transaction. Each tile is independently a mine with probability p. Reveals and payouts are computed on ciphertexts.
        </p>
      </header>

      <section className="card p-5">
        <h2 className="font-display text-xl">Architecture</h2>
        <div className="mt-4">
          <ArchitectureDiagram />
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="card p-5">
          <h2 className="font-display text-xl">Round state machine</h2>
          <ol className="mt-3 space-y-2 text-sm">
            {STATES.map(([s, fn, d]) => (
              <li key={fn} className="flex gap-3">
                <span className="w-24 shrink-0 font-mono text-mint">{s}</span>
                <span>
                  <code className="font-mono">{fn}</code> — <span className="text-muted">{d}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
        <div className="card p-5">
          <h2 className="font-display text-xl">Odds (exact, on-chain)</h2>
          <table className="mt-3 w-full text-left text-sm">
            <thead className="text-muted">
              <tr>
                <th className="py-1 font-normal">Level</th>
                <th className="py-1 font-normal">Mine p</th>
                <th className="py-1 font-normal">Max tiles</th>
                <th className="py-1 font-normal">1 tile</th>
                <th className="py-1 font-normal">Max</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular">
              {[Level.CALM, Level.CLASSIC, Level.WILD].map((l) => (
                <tr key={l} className="border-t hairline">
                  <td className="py-1.5 font-sans">{LEVEL_NAMES[l]}</td>
                  <td>{LEVELS[l].p}</td>
                  <td>{LEVELS[l].kMax}</td>
                  <td>{multToNumber(multQ16(l, 1)).toFixed(4)}×</td>
                  <td>{multToNumber(multQ16(l, LEVELS[l].kMax)).toFixed(2)}×</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted">multQ16(k) = ⌊0.99 · 2¹⁶ · (n/d)ᵏ⌋ → RTP ≤ 99% at every step.</p>
        </div>
      </section>

      <section className="card p-5">
        <h2 className="font-display text-xl">Who can decrypt what (ACL)</h2>
        <table className="mt-3 w-full text-left text-sm">
          <thead className="text-muted">
            <tr>
              <th className="py-1 font-normal">Value</th>
              <th className="py-1 font-normal">While live</th>
              <th className="py-1 font-normal">After the round</th>
            </tr>
          </thead>
          <tbody>
            {ACL.map(([v, live, after]) => (
              <tr key={v} className="border-t hairline">
                <td className="py-1.5 font-mono">{v}</td>
                <td className="py-1.5">{live}</td>
                <td className="py-1.5 text-muted">{after}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card p-5">
        <h2 className="font-display text-xl">Measured FHE cost (HCU)</h2>
        <div className="mt-3">
          <HcuTable />
        </div>
      </section>

      <section className="card p-5">
        <h2 className="font-display text-xl">Threat model (summary)</h2>
        <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          {THREATS.map(([t, m]) => (
            <li key={t} className="rounded-lg border hairline p-3">
              <p className="font-medium">{t}</p>
              <p className="text-muted">{m}</p>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">Full document: docs/THREAT_MODEL.md in the repository.</p>
      </section>

      <section>
        <h2 className="font-display text-xl">Technical walkthrough</h2>
        <div className="mt-3">
          <Video url={TECH_VIDEO_URL} title="Blind Mines — technical walkthrough" />
        </div>
      </section>
    </div>
  );
}
