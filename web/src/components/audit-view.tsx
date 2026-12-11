"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  LEVEL_NAMES,
  auditRound,
  levelStats,
  overall,
  type Check,
  type RoundEvidence,
} from "@blind-mines/shared";
import { ADDRESSES, txUrl } from "@/lib/config";
import { gatherEvidence } from "@/lib/evidence";
import { Board, tileStates } from "./board";
import { useAccountCtx } from "./account-ctx";
import { useToast } from "./toast";
import {
  attestBoard,
  explain,
  publishBoard,
  readRound,
  Status,
} from "@/lib/game";
import { defer } from "@/lib/defer";

const BADGE: Record<string, string> = {
  PASS: "bg-gem/15 text-gem",
  FAIL: "bg-coral/15 text-coral",
  PENDING: "bg-amber/15 text-amber",
};

export function Badge({ s }: { s: string }) {
  return (
    <span className={`rounded px-1.5 py-0.5 font-mono text-[11px] ${BADGE[s]}`}>
      {s}
    </span>
  );
}

type Row = { ev: RoundEvidence; checks: Check[] };

function download(name: string, data: unknown) {
  const blob = new Blob(
    [
      JSON.stringify(
        data,
        (_, v) => (typeof v === "bigint" ? v.toString() : v),
        2,
      ),
    ],
    { type: "application/json" },
  );
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** /verify: runs every check in the browser, from public chain data only (no wallet). */
export function AuditTable() {
  const [rows, setRows] = useState<Row[]>();
  const [progress, setProgress] = useState<[number, number]>();
  const [relayer, setRelayer] = useState(false);
  const [error, setError] = useState<string>();

  const run = useCallback(async () => {
    if (!ADDRESSES.blindMines) return;
    setError(undefined);
    setRows(undefined);
    try {
      const { evidence } = await gatherEvidence(ADDRESSES.blindMines, {
        relayer,
        onProgress: (d, t) => setProgress([d, t]),
      });
      setRows(evidence.map((ev) => ({ ev, checks: auditRound(ev) })).reverse());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProgress(undefined);
    }
  }, [relayer]);

  useEffect(() => defer(() => void run()), []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ADDRESSES.blindMines)
    return <p className="text-muted">Contracts not configured.</p>;
  const pass = rows?.filter((r) => overall(r.checks) === "PASS").length ?? 0;
  const fail = rows?.filter((r) => overall(r.checks) === "FAIL").length ?? 0;
  const pend = rows?.filter((r) => overall(r.checks) === "PENDING").length ?? 0;
  const stats = rows ? levelStats(rows.map((r) => r.ev)) : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={run}
          disabled={!!progress}
          className="min-w-[11.5rem] rounded-lg bg-mint px-4 py-2 font-semibold tabular-nums text-bg disabled:opacity-50"
        >
          {progress
            ? `Checking ${progress[0]}/${progress[1]}…`
            : "Re-run all checks"}
        </button>
        <label className="flex items-center gap-2 text-sm text-muted">
          <input
            type="checkbox"
            checked={relayer}
            onChange={(e) => setRelayer(e.target.checked)}
          />
          Also re-decrypt published boards via the Zama relayer
        </label>
        <button
          type="button"
          disabled={!rows}
          className="ml-auto rounded-lg border hairline px-3 py-2 text-sm hover:bg-surface-2 disabled:opacity-40"
          onClick={() =>
            rows &&
            download("audit-report.json", {
              generatedAt: new Date().toISOString(),
              source: "browser /verify",
              game: ADDRESSES.blindMines,
              summary: { rounds: rows.length, pass, fail, pending: pend },
              levels: stats,
              rounds: rows.map((r) => ({
                roundId: r.ev.roundId,
                overall: overall(r.checks),
                checks: r.checks,
                evidence: r.ev,
              })),
            })
          }
        >
          Download audit-report.json
        </button>
      </div>
      {error && (
        <p className="text-coral">RPC error: {error}. Retry in a moment.</p>
      )}
      {/* The summary line is always rendered and the table keeps a minimum height while loading, so nothing jumps
          when ~100 rounds arrive at once (Lighthouse measured CLS 0.9 before). */}
      <p className="min-h-[1.25rem] text-sm">
        {rows ? (
          <>
            <b>{rows.length}</b> rounds ·{" "}
            <span className="text-gem">{pass} PASS</span> ·{" "}
            <span className="text-coral">{fail} FAIL</span> ·{" "}
            <span className="text-amber">{pend} PENDING</span> (pending =
            waiting for the 96-block delay or attestation)
          </>
        ) : (
          <span className="text-muted">Reading every round from Sepolia…</span>
        )}
      </p>

      <div
        className={`card overflow-x-auto p-0 ${rows ? "" : "min-h-[70vh]"}`}
        tabIndex={0}
        role="region"
        aria-label="Rounds and their audit results"
        data-tour="verify-table"
      >
        <table className="w-full min-w-[760px] text-left text-sm">
          <caption className="sr-only">Per-round verification checks</caption>
          <thead className="border-b hairline text-muted">
            <tr>
              <th className="p-3 font-normal">Round</th>
              <th className="p-3 font-normal">Level</th>
              <th className="p-3 font-normal">Sealed</th>
              <th className="p-3 font-normal">No ACL key</th>
              <th className="p-3 font-normal">Delay</th>
              <th className="p-3 font-normal">KMS proof</th>
              <th className="p-3 font-normal">Outcome</th>
              <th className="p-3 font-normal">Payout tx</th>
              <th className="p-3 font-normal">Overall</th>
            </tr>
          </thead>
          <tbody>
            {!rows && (
              <tr>
                <td colSpan={9} className="p-6 text-center text-muted">
                  {progress
                    ? `Reading chain data… ${progress[0]}/${progress[1]}`
                    : "Loading…"}
                </td>
              </tr>
            )}
            {rows?.map(({ ev, checks }) => (
              <tr key={ev.roundId} className="border-t hairline">
                <td className="p-3 font-mono">
                  <Link
                    className="hover:text-mint"
                    href={`/verify/${ev.roundId}`}
                  >
                    #{ev.roundId}
                  </Link>
                </td>
                <td className="p-3">{LEVEL_NAMES[ev.level]}</td>
                {checks.map((c) => (
                  <td key={c.id} className="p-3" title={c.detail}>
                    <Badge s={c.status} />
                  </td>
                ))}
                <td className="p-3">
                  <Badge s={overall(checks)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {rows && (
        <div className="card p-5">
          <h2 className="font-display text-lg">
            Observed mine rate on attested boards (recomputed in your browser)
          </h2>
          <table className="mt-3 w-full text-left text-sm">
            <thead className="text-muted">
              <tr>
                <th className="py-1 font-normal">Level</th>
                <th className="py-1 font-normal">p</th>
                <th className="py-1 font-normal">Boards</th>
                <th className="py-1 font-normal">Mines / tiles</th>
                <th className="py-1 font-normal">Observed</th>
                <th className="py-1 font-normal">95% Wilson CI</th>
                <th className="py-1 font-normal">p inside CI</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular">
              {stats.map((s) => (
                <tr key={s.level} className="border-t hairline">
                  <td className="py-1.5 font-sans">{s.level}</td>
                  <td>{s.p}</td>
                  <td>{s.rounds}</td>
                  <td>
                    {s.mines}/{s.tiles}
                  </td>
                  <td>{s.tiles ? s.observed.toFixed(4) : "—"}</td>
                  <td>
                    {s.tiles
                      ? `[${s.ci95[0].toFixed(4)}, ${s.ci95[1].toFixed(4)}]`
                      : "—"}
                  </td>
                  <td
                    className={
                      s.tiles
                        ? s.insideCI
                          ? "text-gem"
                          : "text-amber"
                        : "text-muted"
                    }
                  >
                    {s.tiles ? (s.insideCI ? "yes" : "no") : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** /verify/[id]: one round, every check with its evidence, plus "Attest now". */
export function RoundAudit({ id }: { id: string }) {
  const acc = useAccountCtx();
  const toast = useToast();
  const [row, setRow] = useState<Row>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!ADDRESSES.blindMines) return;
    try {
      const { evidence } = await gatherEvidence(ADDRESSES.blindMines, {
        ids: [id],
        relayer: true,
      });
      const ev = evidence[0];
      if (!ev) return setError("Round not found.");
      setRow({ ev, checks: auditRound(ev) });
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => defer(() => void load()), [load]);

  const attestNow = async () => {
    const c = acc.ctx();
    if (!c)
      return toast.push(
        "info",
        "Start a guest session or connect a wallet to send the attestation (anyone can).",
      );
    setBusy(true);
    try {
      const r = await readRound(c.pc, c.game, BigInt(id));
      if (r.status === Status.SETTLED) {
        const { hash } = await publishBoard(c, r.id);
        toast.push("success", "Board published.", txUrl(hash));
      }
      const { hash } = await attestBoard(c, r.id, r.board);
      toast.push("success", "Attested.", txUrl(hash));
      await load();
    } catch (e) {
      toast.push("error", explain(e));
    } finally {
      setBusy(false);
    }
  };

  const pending = (msg: string, tone = "text-muted") => (
    <div className="space-y-3">
      <h1 className="font-display text-2xl">Round #{id}</h1>
      <p className={tone} role="status">
        {msg}
      </p>
    </div>
  );
  if (!ADDRESSES.blindMines) return pending("Contracts not configured.");
  if (error) return pending(error, "text-coral");
  if (!row) return pending("Gathering evidence from the chain…");
  const { ev, checks } = row;
  const links: [string, string | undefined][] = [
    ["Bet", ev.started?.txHash],
    ["Settle", ev.settled?.txHash],
    ["Publish", ev.published?.txHash],
    ["Attest", ev.attested?.txHash],
  ];
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <h1 className="font-display text-2xl">Round #{ev.roundId}</h1>
          <Badge s={overall(checks)} />
        </div>
        <p className="text-sm text-muted">
          {LEVEL_NAMES[ev.level]} · player{" "}
          <span className="font-mono">{ev.player}</span>
        </p>
        <ul className="space-y-2">
          {checks.map((c) => (
            <li key={c.id} className="card p-3">
              <div className="flex items-center gap-2">
                <Badge s={c.status} />
                <span className="font-medium">{c.label}</span>
              </div>
              <p className="mt-1 break-all font-mono text-xs text-muted">
                {c.detail}
              </p>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-3 text-sm">
          {links.map(([k, h]) =>
            h ? (
              <a
                key={k}
                className="text-mint hover:underline"
                href={txUrl(h)}
                target="_blank"
                rel="noreferrer"
              >
                {k} tx ↗
              </a>
            ) : null,
          )}
        </div>
        {ev.status >= Status.SETTLED && ev.status < Status.ATTESTED && (
          <button
            type="button"
            onClick={attestNow}
            disabled={busy}
            className="rounded-lg bg-mint px-4 py-2 font-semibold text-bg disabled:opacity-50"
          >
            {busy ? "Working…" : "Attest now"}
          </button>
        )}
      </div>
      <div>
        <Board
          compact
          states={tileStates({
            opened: ev.openedMask,
            board: ev.attested?.board,
          })}
        />
        <p className="mt-2 text-center text-xs text-muted">
          {ev.attested
            ? "Attested board (KMS-verified). Bright tiles were opened."
            : "Board still sealed (or awaiting attestation)."}
        </p>
      </div>
    </div>
  );
}
