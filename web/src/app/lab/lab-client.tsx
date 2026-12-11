"use client";

import { motion } from "framer-motion";
import { useEffect, useState } from "react";
import { createWalletClient, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { Level, formatCUSDT, UNIT } from "@blind-mines/shared";
import { Turnstile } from "@/components/turnstile";
import { useToast } from "@/components/toast";
import { chain, publicClient, transport } from "@/lib/chain";
import { ADDRESSES, txUrl } from "@/lib/config";
import { getSdk } from "@/lib/fhe";
import { decryptBalance, decryptRound, ensureOperator, explain, play, readRound, type Ctx } from "@/lib/game";

type RoundRec = { game: string; roundId: string; txHash: string; requested: string; acceptedStake: string; won: boolean; promisedPayout: string; balanceDelta: string; phantom: boolean };
type Side = { attacker: string; startBalance: string; endBalance: string; looted: string; net: string; wins: number; rounds: RoundRec[] };
type Results = {
  label: string;
  network: string;
  generatedAt: string;
  summary: {
    unfundedBets: { rounds: number; requestedPerRound: number; attackerStart: number; naiveAttackerNet: number; naiveWins: number; blindAttackerNet: number; blindWins: number };
    phantomPayouts: { naiveWonRounds: number; naiveWonRoundsPaidZero: number; blindWonRounds: number; blindSilentPayouts: number };
    uncoveredBetRefund: { requested: number; acceptedStake: number; lastError: number; txHash: string };
  };
  partA: { naive: Side; blind: Side };
  partB: { naiveHonest: RoundRec[]; blindHonest: RoundRec[] };
};

export function LabClient() {
  const [res, setRes] = useState<Results | null>();
  useEffect(() => {
    fetch("/proofs/exploit-results.json")
      .then((r) => (r.ok ? r.json() : null))
      .then(setRes)
      .catch(() => setRes(null));
  }, []);

  return (
    <div className="space-y-10">
      <SilentZeroDiagram />
      <section aria-labelledby="replay">
        <h2 id="replay" className="font-display text-2xl">Recorded replay on Sepolia</h2>
        {res === undefined && <p className="mt-2 text-muted">Loading…</p>}
        {res === null && (
          <p className="mt-2 text-muted">
            The Sepolia replay (<code className="font-mono">pnpm exploit</code>) has not been recorded on this deployment yet.
            Nothing is shown rather than made-up numbers.
          </p>
        )}
        {res && <Replay r={res} />}
      </section>
      <LiveAttack />
    </div>
  );
}

function Replay({ r }: { r: Results }) {
  const u = r.summary.unfundedBets;
  const p = r.summary.phantomPayouts;
  const cards = [
    {
      name: "NaiveMines",
      tag: "INTENTIONALLY VULNERABLE",
      tone: "coral",
      side: r.partA.naive,
      lines: [
        `Attacker started with ${u.attackerStart} cUSDT and bet ${u.requestedPerRound} cUSDT × ${u.rounds}`,
        `Wins: ${u.naiveWins} · attacker net: +${u.naiveAttackerNet} cUSDT`,
        `Honest winners after the pool drained: ${p.naiveWonRoundsPaidZero} of ${p.naiveWonRounds} "won" round(s) paid 0`,
      ],
    },
    {
      name: "BlindMines",
      tag: "THE FIX",
      tone: "gem",
      side: r.partA.blind,
      lines: [
        `Same attacker, same ${u.rounds} bets: every stake accepted as 0 (lastError = 1)`,
        `"Wins": ${u.blindWins} · attacker net: ${u.blindAttackerNet} cUSDT`,
        `Silent payouts: ${p.blindSilentPayouts}. Uncovered bet refunded in the same tx (lastError = ${r.summary.uncoveredBetRefund.lastError})`,
      ],
    },
  ];
  return (
    <div className="mt-4 grid gap-4 md:grid-cols-2" data-tour="lab-cards">
      {cards.map((c) => (
        <div key={c.name} className={`card p-5 ${c.tone === "coral" ? "border-coral/30" : "border-gem/30"}`}>
          <p className={`font-mono text-xs tracking-widest ${c.tone === "coral" ? "text-coral" : "text-gem"}`}>{c.tag}</p>
          <h3 className="mt-1 font-display text-xl">{c.name}</h3>
          <ul className="mt-3 space-y-1 text-sm">
            {c.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <details className="mt-3 text-xs">
            <summary className="cursor-pointer text-muted">{c.side.rounds.length} attack rounds (tx links)</summary>
            <ul className="mt-2 max-h-56 space-y-0.5 overflow-auto font-mono">
              {c.side.rounds.map((x) => (
                <li key={x.roundId} className="flex justify-between gap-2">
                  <a href={txUrl(x.txHash)} target="_blank" rel="noreferrer" className="hover:text-mint">
                    #{x.roundId}
                  </a>
                  <span>stake {x.acceptedStake}</span>
                  <span className={x.won ? "text-gem" : "text-muted"}>{x.won ? "won" : "lost"}</span>
                  <span>Δ {x.balanceDelta}</span>
                </li>
              ))}
            </ul>
          </details>
        </div>
      ))}
      <p className="text-xs text-muted md:col-span-2">
        Source: <a className="underline" href="/proofs/exploit-results.json">exploit-results.json</a> ({r.network}, {r.generatedAt}). Balance
        deltas are user-decrypted by the attacker wallets.
      </p>
    </div>
  );
}

function SilentZeroDiagram() {
  const steps = [
    { who: "Attacker", text: "balance: 0.000001 cUSDT", c: "text-amber" },
    { who: "play(100 cUSDT)", text: "confidentialTransferFrom(attacker → game, 100)", c: "text-ink" },
    { who: "ERC-7984", text: "balance too low → transfers 0, tx still succeeds", c: "text-coral" },
    { who: "Naive game", text: "stores requested = 100 → pays 100 × m on a win", c: "text-coral" },
    { who: "Blind game", text: "uses sent = 0 → stake 0, lastError = 1, pays 0", c: "text-gem" },
  ];
  return (
    <section aria-labelledby="mech" className="card p-6">
      <h2 id="mech" className="font-display text-2xl">The silent-zero mechanic</h2>
      <p className="mt-1 max-w-3xl text-sm text-muted">
        A contract can&apos;t branch or revert on encrypted conditions. OpenZeppelin&apos;s ERC-7984 computes{" "}
        <code className="font-mono text-mint">transferred = select(success, amount, 0)</code>. A short balance moves 0 and the
        transaction confirms.
      </p>
      <ol className="mt-5 grid gap-3 md:grid-cols-5">
        {steps.map((s, i) => (
          <motion.li
            key={s.who}
            initial={{ opacity: 0, x: -10 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ delay: i * 0.25 }}
            className="rounded-xl border hairline bg-surface-2/50 p-3 text-sm"
          >
            <p className="font-mono text-xs text-muted">{i + 1}. {s.who}</p>
            <p className={`mt-1 ${s.c}`}>{s.text}</p>
          </motion.li>
        ))}
      </ol>
    </section>
  );
}

type LiveState = { step: string; naive?: { delta: bigint; stake?: bigint; won?: boolean; tx: Hex }; blind?: { delta: bigint; stake?: bigint; won?: boolean; tx: Hex } };

/** Live attack: a fresh lab burner holding exactly 0.000001 cUSDT plays one 100-cUSDT WILD Quick round on each game. */
function LiveAttack() {
  const toast = useToast();
  const [state, setState] = useState<LiveState>();
  const [captcha, setCaptcha] = useState(false);
  if (!ADDRESSES.blindMines || !ADDRESSES.naiveMines) return null;

  const run = async (token: string) => {
    setCaptcha(false);
    try {
      const pk = generatePrivateKey();
      const account = privateKeyToAccount(pk);
      setState({ step: "Funding a fresh lab wallet with exactly 0.000001 cUSDT…" });
      const r = await fetch("/api/lab", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: account.address, turnstileToken: token }),
      });
      const b = await r.json();
      if (!r.ok) throw new Error(b.error ?? "Funding failed");
      const pc = publicClient();
      const wc = createWalletClient({ account, chain, transport: transport() });
      const sdk = getSdk(pc, wc);
      const out: LiveState = { step: "" };
      // Blind first: it accepts 0 and refunds, so Naive then also starts from exactly 1 unit.
      for (const [key, game] of [
        ["blind", ADDRESSES.blindMines],
        ["naive", ADDRESSES.naiveMines],
      ] as const) {
        const ctx: Ctx = { pc, wc, sdk, account: account.address, game: game as Address };
        setState({ ...out, step: `${key === "naive" ? "NaiveMines" : "BlindMines"}: approving and encrypting 100 cUSDT…` });
        await ensureOperator(ctx);
        const before = await decryptBalance(ctx);
        setState({ ...out, step: `${key === "naive" ? "NaiveMines" : "BlindMines"}: playing a 100-cUSDT Quick round (1 tile, WILD)…` });
        const res = await play(ctx, { stake: 100n * UNIT, level: Level.WILD, tiles: 1, quick: true });
        const round = await readRound(pc, ctx.game, res.roundId);
        const priv = await decryptRound(ctx, round);
        const after = await decryptBalance(ctx);
        out[key] = { delta: after - before, stake: priv.stake, won: priv.alive, tx: res.hash };
      }
      setState({ ...out, step: "done" });
    } catch (e) {
      toast.push("error", explain(e));
      setState(undefined);
    }
  };

  return (
    <section aria-labelledby="live" className="card p-6">
      <h2 id="live" className="font-display text-2xl">Run the attack yourself</h2>
      <p className="mt-1 max-w-3xl text-sm text-muted">
        We create a fresh lab wallet in your browser and the server funds it with gas and <b>exactly 0.000001 cUSDT</b>. It
        then bets 100 cUSDT on one WILD Quick round against each contract. Limited to 3 runs per day.
      </p>
      {!state && !captcha && (
        <button type="button" onClick={() => setCaptcha(true)} className="mt-4 rounded-lg bg-coral px-4 py-2 font-semibold text-bg">
          Run the attack on Sepolia
        </button>
      )}
      {captcha && (
        <div className="mt-4 max-w-sm">
          <Turnstile action="lab" onToken={run} />
        </div>
      )}
      {state && (
        <div className="mt-4 space-y-2 text-sm">
          {state.step && state.step !== "done" && <p className="text-mint">{state.step}</p>}
          {(["blind", "naive"] as const).map((k) =>
            state[k] ? (
              <p key={k}>
                <b>{k === "naive" ? "NaiveMines" : "BlindMines"}</b>: accepted stake {formatCUSDT(state[k]!.stake ?? 0n)} ·{" "}
                {state[k]!.won ? "won" : "lost"} · attacker balance change{" "}
                <span className={state[k]!.delta > 0n ? "text-coral" : "text-gem"}>{formatCUSDT(state[k]!.delta)}</span> cUSDT ·{" "}
                <a className="text-mint underline" href={txUrl(state[k]!.tx)} target="_blank" rel="noreferrer">
                  tx
                </a>
              </p>
            ) : null,
          )}
          {state.step === "done" && (
            <p className="text-muted">
              WILD is a coin flip, so a single Naive round wins about half the time. When it wins, the 0.000001-cUSDT wallet walks
              away with ~198 cUSDT. On Blind the accepted stake is always 0.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
