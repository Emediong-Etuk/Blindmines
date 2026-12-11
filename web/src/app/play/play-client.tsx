"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  LEVELS,
  LEVEL_NAMES,
  Level,
  MAX_STAKE,
  REVEAL_DELAY_BLOCKS,
  formatCUSDT,
  multQ16,
  multToNumber,
  parseCUSDT,
  payoutFor,
  popcount,
} from "@blind-mines/shared";
import { Board, tileStates } from "@/components/board";
import { useAccountCtx } from "@/components/account";
import { StartButtons, Steps } from "@/components/account-chip";
import { useToast } from "@/components/toast";
import { ADDRESSES, txUrl } from "@/lib/config";
import {
  ERROR_TEXT,
  Status,
  activeRoundOf,
  attestBoard,
  decryptBalance,
  decryptRound,
  ensureOperator,
  explain,
  isOperator,
  play,
  publishBoard,
  readRound,
  reveal,
  revokeOperator,
  settle,
  type PrivateView,
  type RoundView,
} from "@/lib/game";
import { indexRounds, type IndexedRound } from "@/lib/rounds";
import { defer } from "@/lib/defer";

type Mode = "quick" | "classic";
type Prefs = { level: Level; stake: string; mode: Mode };
const PRESETS = ["1", "5", "10", "25", "100"];
const loadPrefs = (): Prefs => {
  try {
    return { level: Level.CLASSIC, stake: "1", mode: "quick", ...JSON.parse(localStorage.getItem("bm:prefs") ?? "{}") };
  } catch {
    return { level: Level.CLASSIC, stake: "1", mode: "quick" };
  }
};

type Phase = "idle" | "approving" | "encrypting" | "betting" | "revealing" | "settling" | "publishing" | "attesting";

export function PlayClient() {
  const acc = useAccountCtx();
  const toast = useToast();
  const [prefs, setPrefs] = useState<Prefs>({ level: Level.CLASSIC, stake: "1", mode: "quick" });
  const [selected, setSelected] = useState(0);
  const [round, setRound] = useState<RoundView>();
  const [priv, setPriv] = useState<PrivateView>({});
  const [lastBatch, setLastBatch] = useState(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [balance, setBalance] = useState<bigint>();
  const [block, setBlock] = useState<bigint>();
  const [history, setHistory] = useState<IndexedRound[]>([]);
  const [ping, setPing] = useState(0);
  const [operatorOk, setOperatorOk] = useState<boolean>();

  useEffect(() => defer(() => setPrefs(loadPrefs())), []);
  useEffect(() => localStorage.setItem("bm:prefs", JSON.stringify(prefs)), [prefs]);

  const active = round?.status === Status.ACTIVE;
  // Level, clicks and the multiplier ladder follow the active round; once it is over they describe the next round
  // (a finished round showed its last multiplier after a mine hit, which read like a win). Its outcome has its own card.
  const level = active ? round.level : prefs.level;
  const kMax = LEVELS[level].kMax;
  const clicks = active ? round.clicks : 0;
  const dead = active && priv.alive === false;

  let stakeUnits = 0n;
  let stakeErr = "";
  try {
    stakeUnits = parseCUSDT(prefs.stake || "0");
    if (stakeUnits <= 0n) stakeErr = "Enter a stake.";
    else if (stakeUnits > MAX_STAKE) stakeErr = "Max stake is 100 cUSDT.";
  } catch {
    stakeErr = "Enter a number, up to 6 decimals.";
  }

  // ───────── data refresh ─────────
  const refreshBalance = useCallback(async () => {
    const c = acc.ctx();
    if (!c || !acc.ready) return;
    try {
      setBalance(await decryptBalance(c));
    } catch {
      /* permit not granted yet */
    }
  }, [acc]);

  const loadRound = useCallback(
    async (id: bigint, withError = false) => {
      const c = acc.ctx();
      if (!c) return;
      const r = await readRound(c.pc, c.game, id);
      setRound(r);
      try {
        setPriv(await decryptRound(c, r, withError));
      } catch (e) {
        toast.push("error", `Could not decrypt your round yet: ${explain(e)}`);
      }
      return r;
    },
    [acc, toast],
  );

  const loadHistory = useCallback(async () => {
    const c = acc.ctx();
    if (!c || !ADDRESSES.blindMines) return;
    try {
      const { rounds } = await indexRounds(c.pc, c.game, { player: c.account });
      setHistory([...rounds.values()].sort((a, b) => Number(b.roundId) - Number(a.roundId)).slice(0, 12));
    } catch {
      /* RPC hiccup: history is optional */
    }
  }, [acc]);

  // Resume an active round on load; otherwise show the latest round.
  useEffect(() => {
    const c = acc.ctx();
    if (!c || !acc.ready) return;
    (async () => {
      const id = await activeRoundOf(c.pc, c.game, c.account);
      if (id > 0n) await loadRound(id);
      setOperatorOk(await isOperator(c.pc, c.account, c.game));
      void refreshBalance();
      void loadHistory();
    })().catch(() => {});
  }, [acc.ready, acc.address]); // eslint-disable-line react-hooks/exhaustive-deps

  // Block clock (for the publication countdown).
  useEffect(() => {
    const c = acc.ctx();
    const pc = c?.pc;
    if (!pc) return;
    const unwatch = pc.watchBlockNumber({ onBlockNumber: setBlock, pollingInterval: 6_000 });
    return () => unwatch();
  }, [acc.address]); // eslint-disable-line react-hooks/exhaustive-deps

  // ───────── actions ─────────
  const toggle = (i: number) => {
    const bit = 1 << i;
    setSelected((s) => {
      const next = s & bit ? s & ~bit : s | bit;
      if (popcount(next) + clicks > kMax) {
        toast.push("info", `${LEVEL_NAMES[level]} allows at most ${kMax} tiles per round.`);
        return s;
      }
      return next;
    });
  };

  const onPlay = async () => {
    const c = acc.ctx();
    if (!c || stakeErr) return;
    try {
      setPhase("approving");
      if (!(await isOperator(c.pc, c.account, c.game))) {
        toast.push("info", "One-time approval: let the game pull your stake for 30 days (revocable).");
        await ensureOperator(c);
        setOperatorOk(true);
      }
      setPhase("encrypting");
      const quick = prefs.mode === "quick";
      const tiles = selected;
      setPhase("betting");
      const res = await play(c, { stake: stakeUnits, level: prefs.level, tiles, quick });
      setLastBatch(tiles);
      setSelected(0);
      toast.push("success", `Round #${res.roundId} sealed (${Math.round(res.encryptMs)} ms to encrypt).`, txUrl(res.hash));
      const r = await loadRound(res.roundId, true);
      setPing((p) => p + 1);
      const p = r && (await decryptRound(c, r, true));
      if (p?.lastError) toast.push("error", ERROR_TEXT[p.lastError] ?? `Error code ${p.lastError}`);
      // Mine hit on a Classic first reveal: auto-settle.
      if (r && r.status === Status.ACTIVE && p?.alive === false) await doSettle(r.id, true);
      void refreshBalance();
      void loadHistory();
    } catch (e) {
      toast.push("error", explain(e));
    } finally {
      setPhase("idle");
    }
  };

  const doSettle = async (id: bigint, auto = false) => {
    const c = acc.ctx();
    if (!c) return;
    setPhase("settling");
    try {
      const { hash } = await settle(c, id);
      toast.push(auto ? "info" : "success", auto ? "Mine hit: round settled." : "Cashed out.", txUrl(hash));
      await loadRound(id);
      void refreshBalance();
      void loadHistory();
    } catch (e) {
      toast.push("error", explain(e));
    } finally {
      setPhase("idle");
    }
  };

  const onReveal = async () => {
    const c = acc.ctx();
    if (!c || !round || !selected) return;
    setPhase("revealing");
    const tiles = selected;
    try {
      await reveal(c, round.id, tiles);
      setLastBatch(tiles);
      setSelected(0);
      const r = await loadRound(round.id);
      setPing((p) => p + 1);
      const p = r && (await decryptRound(c, r));
      if (r && p?.alive === false) await doSettle(r.id, true);
    } catch (e) {
      toast.push("error", explain(e));
    } finally {
      setPhase("idle");
    }
  };

  const publishable = round && round.status === Status.SETTLED && block !== undefined && block > round.settledBlock + BigInt(REVEAL_DELAY_BLOCKS);
  const onPublishAttest = async () => {
    const c = acc.ctx();
    if (!c || !round) return;
    try {
      if (round.status === Status.SETTLED) {
        setPhase("publishing");
        const { hash } = await publishBoard(c, round.id);
        toast.push("success", "Board published.", txUrl(hash));
      }
      setPhase("attesting");
      const r = await readRound(c.pc, c.game, round.id);
      const { hash } = await attestBoard(c, round.id, r.board);
      toast.push("success", "Board attested with the KMS proof.", txUrl(hash));
      await loadRound(round.id);
      void loadHistory();
    } catch (e) {
      toast.push("error", explain(e));
    } finally {
      setPhase("idle");
    }
  };

  // Publication is automatic while you are on the page.
  useEffect(() => {
    if (publishable && phase === "idle") return defer(() => void onPublishAttest());
  }, [publishable]); // eslint-disable-line react-hooks/exhaustive-deps

  // ───────── derived view ─────────
  const states = useMemo(
    () =>
      tileStates({
        opened: round?.openedMask ?? 0,
        selected,
        pending: phase === "betting" || phase === "revealing" ? selected : 0,
        board: round && round.status === Status.ATTESTED ? round.boardClear : undefined,
        lastBatch,
        lastHit: priv.lastHit,
      }),
    [round, selected, phase, lastBatch, priv.lastHit],
  );

  const stakeKnown = priv.stake ?? (active ? undefined : stakeUnits);
  const cashout = priv.stake !== undefined ? payoutFor(priv.stake, level, clicks) : undefined;
  const ladder = Array.from({ length: 5 }, (_, j) => clicks + 1 + j).filter((k) => k <= kMax);
  const busy = phase !== "idle";

  if (!ADDRESSES.blindMines) {
    return (
      <div className="card p-6">
        <p className="font-display text-xl">Contracts not configured</p>
        <p className="mt-2 text-muted">Set NEXT_PUBLIC_BLIND_MINES_ADDRESS (from proofs/deployments.json) to play.</p>
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
      <section aria-label="Board" className="order-2 lg:order-1">
        <Board states={states} onToggle={toggle} disabled={busy || dead || round?.status === Status.SETTLED} pingKey={ping} />
        <Timeline round={round} block={block} phase={phase} />
      </section>

      <section aria-label="Controls" className="order-1 space-y-4 lg:order-2">
        {!acc.mode || !acc.address ? (
          <div className="card p-5">
            <p className="font-display text-lg">Start playing</p>
            <p className="mt-1 text-sm text-muted">Guest mode needs no wallet and no faucet.</p>
            <div className="mt-4">
              <StartButtons />
            </div>
          </div>
        ) : (
          <div className="card flex items-center justify-between p-4 text-sm">
            <div>
              <p className="text-muted">Encrypted balance (decrypted for you)</p>
              <p className="font-mono text-lg tabular">{balance === undefined ? "…" : `${formatCUSDT(balance, 2)} cUSDT`}</p>
            </div>
            {acc.mode === "guest" && <Steps />}
          </div>
        )}
        {acc.mode === "guest" && acc.steps.funding === "error" && (
          <div className="card p-4 text-sm">
            <p className="text-muted">Funding the guest wallet failed. Try again:</p>
            <div className="mt-3">
              <StartButtons />
            </div>
          </div>
        )}

        {!active && (
          <>
            <fieldset className="card p-4" data-tour="risk">
              <legend className="px-1 text-sm text-muted">Risk</legend>
              <div className="grid grid-cols-3 gap-2">
                {[Level.CALM, Level.CLASSIC, Level.WILD].map((l) => (
                  <button
                    key={l}
                    type="button"
                    aria-pressed={prefs.level === l}
                    onClick={() => {
                      setPrefs((p) => ({ ...p, level: l }));
                      setSelected(0);
                    }}
                    className={`rounded-lg border p-2 text-left text-xs ${prefs.level === l ? "border-mint bg-mint/10" : "hairline hover:bg-surface-2"}`}
                  >
                    <span className="block font-display text-sm text-ink">{LEVEL_NAMES[l]}</span>
                    <span className="block text-muted">mine 1/{Math.round(1 / LEVELS[l].p)} · ≤{LEVELS[l].kMax} tiles</span>
                    <span className="block font-mono text-mint">max {multToNumber(multQ16(l, LEVELS[l].kMax)).toFixed(2)}×</span>
                  </button>
                ))}
              </div>
            </fieldset>

            <div className="card p-4" data-tour="stake">
              <label htmlFor="stake" className="text-sm text-muted">
                Stake (cUSDT, encrypted in your browser)
              </label>
              <div className="mt-2 flex flex-wrap gap-2">
                {PRESETS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={prefs.stake === s}
                    onClick={() => setPrefs((p) => ({ ...p, stake: s }))}
                    className={`rounded-md border px-3 py-1 font-mono text-sm ${prefs.stake === s ? "border-mint text-mint" : "hairline"}`}
                  >
                    {s}
                  </button>
                ))}
                <input
                  id="stake"
                  inputMode="decimal"
                  value={prefs.stake}
                  onChange={(e) => setPrefs((p) => ({ ...p, stake: e.target.value.replace(/[^0-9.]/g, "") }))}
                  className="w-24 rounded-md border hairline bg-bg px-2 py-1 font-mono text-sm"
                  aria-invalid={!!stakeErr}
                  aria-describedby="stake-err"
                />
              </div>
              {stakeErr && (
                <p id="stake-err" className="mt-1 text-xs text-coral">
                  {stakeErr}
                </p>
              )}
            </div>

            <div className="card flex items-center justify-between p-4" data-tour="mode">
              <span className="text-sm text-muted">Mode</span>
              <div className="flex rounded-lg border hairline p-0.5" role="radiogroup" aria-label="Mode">
                {(["quick", "classic"] as Mode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={prefs.mode === m}
                    onClick={() => setPrefs((p) => ({ ...p, mode: m }))}
                    className={`rounded-md px-3 py-1 text-sm ${prefs.mode === m ? "bg-mint text-bg" : "text-muted"}`}
                  >
                    {m === "quick" ? "Quick (1 tx)" : "Classic"}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        <div className="card p-4" data-tour="cashout">
          <Ladder level={level} clicks={clicks} next={ladder} stake={stakeKnown} selected={popcount(selected)} />
          {!active ? (
            <button
              type="button"
              disabled={!acc.ready || busy || !!stakeErr || (prefs.mode === "quick" && !selected)}
              onClick={onPlay}
              className="mt-4 w-full rounded-lg bg-mint px-4 py-3 font-semibold text-bg transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {phase === "approving"
                ? "Approving the game…"
                : phase === "encrypting"
                  ? "Encrypting stake…"
                : phase === "betting"
                  ? "Sealing board…"
                  : prefs.mode === "quick"
                    ? selected
                      ? `Play ${popcount(selected)} tile${popcount(selected) > 1 ? "s" : ""} · ${prefs.stake || 0} cUSDT`
                      : "Pick tiles, then play"
                    : `Bet ${prefs.stake || 0} cUSDT${selected ? ` + open ${popcount(selected)}` : ""}`}
            </button>
          ) : (
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy || !selected || dead}
                onClick={onReveal}
                className="rounded-lg border border-mint/50 px-4 py-3 text-mint hover:bg-mint/10 disabled:opacity-40"
              >
                {phase === "revealing" ? "Revealing…" : selected ? `Reveal ${popcount(selected)}` : "Select tiles"}
              </button>
              <button
                type="button"
                disabled={busy || dead}
                onClick={() => round && doSettle(round.id)}
                className={`rounded-lg px-4 py-3 font-semibold text-bg disabled:opacity-40 ${clicks > 0 ? "animate-pulse-ring bg-gem" : "bg-amber"}`}
              >
                {phase === "settling"
                  ? "Settling…"
                  : clicks === 0
                    ? "Cancel (refund)"
                    : `Cash out ${cashout !== undefined ? formatCUSDT(cashout, 2) : "…"}`}
              </button>
            </div>
          )}
          {!acc.ready && acc.mode && acc.steps.funding !== "error" && <p className="mt-2 text-xs text-muted">Finishing setup…</p>}
          {operatorOk && acc.mode === "wallet" && (
            <button
              type="button"
              className="mt-2 text-xs text-muted underline"
              onClick={async () => {
                const c = acc.ctx();
                if (!c) return;
                try {
                  await revokeOperator(c);
                  setOperatorOk(false);
                  toast.push("success", "Operator approval revoked.");
                } catch (e) {
                  toast.push("error", explain(e));
                }
              }}
            >
              Revoke game approval
            </button>
          )}
        </div>

        <Result round={round} priv={priv} />
        <History items={history} />
      </section>
    </div>
  );
}

function Ladder({ level, clicks, next, stake, selected }: { level: Level; clicks: number; next: number[]; stake?: bigint; selected: number }) {
  const cur = multToNumber(multQ16(level, clicks));
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-sm text-muted">Multiplier</span>
        <motion.span key={clicks} initial={{ scale: 1.25 }} animate={{ scale: 1 }} className="font-mono text-2xl tabular text-mint">
          {cur.toFixed(4)}×
        </motion.span>
      </div>
      <ol className="mt-2 grid grid-cols-5 gap-1 text-center font-mono text-[11px]" aria-label="Next multipliers">
        {next.map((k, j) => (
          <li key={k} className={`rounded border px-1 py-1 ${j < selected ? "border-mint/60 text-mint" : "hairline text-muted"}`}>
            <span className="block">{k}</span>
            <span className="block">{multToNumber(multQ16(level, k)).toFixed(2)}×</span>
          </li>
        ))}
      </ol>
      {stake !== undefined && next.length > 0 && (
        <p className="mt-2 text-xs text-muted">
          Survive {Math.max(selected, 1)} more → {formatCUSDT(payoutFor(stake, level, clicks + Math.max(selected, 1)), 2)} cUSDT
        </p>
      )}
    </div>
  );
}

function Timeline({ round, block, phase }: { round?: RoundView; block?: bigint; phase: Phase }) {
  const s = round?.status ?? Status.NONE;
  const due = round && round.settledBlock > 0n ? round.settledBlock + BigInt(REVEAL_DELAY_BLOCKS) + 1n : undefined;
  const left = due !== undefined && block !== undefined ? (due > block ? Number(due - block) : 0) : undefined;
  const items = [
    { label: "Bet sent", done: s >= Status.ACTIVE || phase === "betting" },
    { label: "Board sealed", done: s >= Status.ACTIVE },
    { label: "Reveal", done: (round?.clicks ?? 0) > 0 },
    { label: "Settled", done: s >= Status.SETTLED },
    {
      label: s >= Status.PUBLISHED ? "Board published" : left !== undefined && s === Status.SETTLED ? `Published in ~${Math.ceil((left * 12) / 60)} min` : "Board published",
      done: s >= Status.PUBLISHED,
    },
    { label: "Attested", done: s >= Status.ATTESTED },
  ];
  return (
    <ol className="mx-auto mt-5 flex max-w-[460px] flex-wrap items-center gap-x-1 gap-y-2 text-[11px]" data-tour="timeline" aria-label="Round timeline">
      {items.map((it, i) => (
        <li key={i} className="flex items-center gap-1">
          <span className={`h-2 w-2 rounded-full ${it.done ? "bg-mint" : "bg-surface-2"}`} aria-hidden />
          <span className={it.done ? "text-ink" : "text-muted"}>{it.label}</span>
          {i < items.length - 1 && <span className="mx-1 text-muted" aria-hidden>→</span>}
        </li>
      ))}
      {round && (
        <li className="w-full">
          <Link href={`/verify/${round.id}`} className="text-mint hover:underline">
            Verify round #{round.id.toString()} →
          </Link>
        </li>
      )}
    </ol>
  );
}

function Result({ round, priv }: { round?: RoundView; priv: PrivateView }) {
  if (!round || round.status < Status.SETTLED) return null;
  const won = priv.payout !== undefined && priv.payout > 0n;
  const refunded = priv.stake === 0n;
  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className={`card p-4 ${won ? "border-gem/40" : refunded ? "border-amber/40" : "border-coral/40"}`}
        role="status"
      >
        <p className="font-display text-lg">
          {refunded ? "Bet refunded" : won ? `You won ${formatCUSDT(priv.payout!, 2)} cUSDT` : round.clicks === 0 ? "Cancelled" : "Mine hit"}
        </p>
        <p className="text-sm text-muted">
          {priv.lastError ? ERROR_TEXT[priv.lastError] : refunded ? "Nothing was taken." : `Stake ${formatCUSDT(priv.stake ?? 0n, 2)} · ${round.clicks} tiles opened.`}
        </p>
      </motion.div>
    </AnimatePresence>
  );
}

function History({ items }: { items: IndexedRound[] }) {
  if (!items.length) return null;
  return (
    <div className="card p-4">
      <p className="text-sm text-muted">Your rounds</p>
      <ul className="mt-2 divide-y divide-white/5 text-sm">
        {items.map((r) => (
          <li key={r.roundId} className="flex items-center justify-between py-1.5">
            <Link href={`/verify/${r.roundId}`} className="font-mono hover:text-mint">
              #{r.roundId}
            </Link>
            <span className="text-muted">{LEVEL_NAMES[r.level]}</span>
            <span className={r.won === undefined ? "text-muted" : r.won ? "text-gem" : "text-coral"}>
              {r.attestTx ? (r.won ? "won" : "lost") : r.settleTx ? "settled" : "active"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

