"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatCUSDT } from "@blind-mines/shared";
import { useAccountCtx } from "./account-ctx";
import { useToast } from "./toast";
import { Turnstile } from "./turnstile";
// @/lib/game (viem, ABIs) is imported on use: this chip is on every page, including the light ones.
const game = () => import("@/lib/game");
import { addressUrl, txUrl } from "@/lib/config";

const short = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "");

/** Header chip: "Play as guest" / "Connect wallet", or the active account with its panel. */
export function AccountChip() {
  const acc = useAccountCtx();
  const [open, setOpen] = useState(false);

  if (acc.mode === "wallet" || (acc.walletConnected && !acc.mode)) {
    const chip = "flex items-center gap-2 rounded-md border hairline bg-surface px-3 py-1.5 text-sm";
    if (!acc.walletConnected)
      return (
        <button type="button" className={chip} onClick={() => acc.openConnect()}>
          Connect wallet
        </button>
      );
    if (!acc.chainOk)
      return (
        <button type="button" className={`${chip} text-coral`} onClick={() => acc.openChain()}>
          Switch to Sepolia
        </button>
      );
    return (
      <button
        type="button"
        className={chip}
        onClick={() => {
          if (!acc.mode) acc.chooseWallet();
          acc.openAccount();
        }}
      >
        <span className="h-2 w-2 rounded-full bg-mint" aria-hidden />
        <span className="font-mono">{short(acc.walletAddress)}</span>
      </button>
    );
  }
  if (acc.mode === "guest" && acc.address) {
    return (
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex items-center gap-2 rounded-md border hairline bg-surface px-3 py-1.5 text-sm"
        >
          <span className="h-2 w-2 rounded-full bg-amber" aria-hidden />
          <span className="font-mono">{short(acc.address)}</span>
          <span className="hidden text-xs text-amber sm:inline">guest</span>
        </button>
        {open && <GuestPanel onClose={() => setOpen(false)} />}
      </div>
    );
  }
  return <StartButtons compact />;
}

export function StartButtons({ compact = false }: { compact?: boolean }) {
  const acc = useAccountCtx();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [needCaptcha, setNeedCaptcha] = useState(false);
  const started = useRef(false);

  const onToken = useCallback(
    async (token: string) => {
      if (started.current) return;
      started.current = true;
      try {
        await acc.startGuest(token);
        toast.push("success", "Guest wallet funded. Setting up encryption in the background…");
      } catch (e) {
        toast.push("error", (await game()).explain(e));
      } finally {
        setBusy(false);
        setNeedCaptcha(false);
        started.current = false;
      }
    },
    [acc, toast],
  );

  return (
    <div className={`flex items-center gap-2 ${compact ? "" : "flex-col sm:flex-row"}`}>
      <button
        type="button"
        data-tour="play-guest"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setNeedCaptcha(true);
        }}
        className={`rounded-lg bg-mint font-semibold text-bg transition hover:brightness-110 disabled:opacity-60 ${
          compact ? "px-3 py-1.5 text-sm" : "animate-pulse-ring px-6 py-3"
        }`}
      >
        {busy ? "Creating guest wallet…" : compact ? "Play as guest" : "Play instantly — no wallet"}
      </button>
      {!compact && (
        <button
          type="button"
          onClick={() => {
            acc.chooseWallet();
            acc.openConnect();
          }}
          className="rounded-lg border hairline px-6 py-3 text-ink hover:bg-surface-2"
        >
          Connect wallet
        </button>
      )}
      {needCaptcha && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" role="dialog" aria-modal aria-label="Checking you are human">
          <div className="card w-full max-w-sm p-5">
            <p className="font-display text-lg">One quick check</p>
            <p className="mt-1 text-sm text-muted">
              We fund a fresh <b className="text-amber">testnet guest wallet</b> with Sepolia ETH and 1,000 test cUSDT. Its key
              stays in this browser only.
            </p>
            <div className="mt-4">
              <Turnstile action="onboard" onToken={onToken} />
            </div>
            <button
              type="button"
              className="mt-3 text-sm text-muted underline"
              onClick={() => {
                setNeedCaptcha(false);
                setBusy(false);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function GuestPanel({ onClose }: { onClose: () => void }) {
  const acc = useAccountCtx();
  const toast = useToast();
  const [balance, setBalance] = useState<string>();
  const [reveal, setReveal] = useState(false);
  const [topping, setTopping] = useState(false);

  useEffect(() => {
    const c = acc.ctx();
    if (!c || !acc.ready) return;
    game()
      .then((g) => g.decryptBalance(c))
      .then((b) => setBalance(formatCUSDT(b, 2)))
      .catch(() => setBalance(undefined));
  }, [acc]);

  return (
    <div className="card absolute right-0 top-11 z-50 w-80 p-4 text-sm shadow-2xl" role="dialog" aria-label="Guest wallet">
      <div className="flex items-center justify-between">
        <p className="font-display text-base">Guest wallet</p>
        <button type="button" onClick={onClose} className="text-muted" aria-label="Close">
          ✕
        </button>
      </div>
      <p className="mt-1 rounded bg-amber/10 px-2 py-1 text-xs text-amber">
        Testnet burner. Never reuse this key on mainnet.
      </p>
      <dl className="mt-3 space-y-1">
        <div className="flex justify-between">
          <dt className="text-muted">Address</dt>
          <dd>
            <a className="font-mono hover:text-mint" href={addressUrl(acc.address!)} target="_blank" rel="noreferrer">
              {short(acc.address)}
            </a>
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">cUSDT (decrypted)</dt>
          <dd className="font-mono tabular">{balance ?? "…"}</dd>
        </div>
      </dl>
      <Steps />
      <div className="mt-3 grid gap-2">
        <button
          type="button"
          className="rounded-md border hairline px-3 py-2 hover:bg-surface-2"
          onClick={() => setReveal((r) => !r)}
        >
          {reveal ? "Hide private key" : "Export private key"}
        </button>
        {reveal && (
          <code className="block break-all rounded bg-bg p-2 font-mono text-[11px] text-amber">{acc.burner?.pk}</code>
        )}
        <button
          type="button"
          disabled={topping}
          className="rounded-md border hairline px-3 py-2 hover:bg-surface-2 disabled:opacity-60"
          onClick={() => setTopping(true)}
        >
          Top up gas
        </button>
        {topping && (
          <Turnstile
            action="topup"
            onToken={async (t) => {
              try {
                const h = await acc.topUp(t);
                toast.push("success", "Sent more Sepolia ETH.", txUrl(h));
              } catch (e) {
                toast.push("error", (await game()).explain(e));
              } finally {
                setTopping(false);
              }
            }}
          />
        )}
        <button
          type="button"
          className="rounded-md px-3 py-2 text-left text-coral hover:bg-coral/10"
          onClick={async () => {
            if (confirm("Forget this guest wallet? Export the key first if you want to keep its funds.")) {
              await acc.signOutGuest();
              onClose();
            }
          }}
        >
          Forget guest wallet
        </button>
      </div>
    </div>
  );
}

export function Steps() {
  const { steps, stepError } = useAccountCtx();
  const items: [keyof typeof steps, string][] = [
    ["funding", "Funding"],
    ["wasm", "Encryption keys"],
    ["operator", "Game approval"],
    ["permit", "Decrypt permit"],
  ];
  return (
    <div className="mt-3">
      <ul className="flex flex-wrap gap-1.5" aria-label="Setup progress">
        {items.map(([k, label]) => (
          <li
            key={k}
            className={`rounded-full px-2 py-0.5 text-[11px] ${
              steps[k] === "done"
                ? "bg-gem/15 text-gem"
                : steps[k] === "running"
                  ? "bg-mint/15 text-mint"
                  : steps[k] === "error"
                    ? "bg-coral/15 text-coral"
                    : "bg-surface-2 text-muted"
            }`}
          >
            {steps[k] === "done" ? "✓ " : steps[k] === "running" ? "… " : ""}
            {label}
          </li>
        ))}
      </ul>
      {stepError && <p className="mt-1 text-xs text-coral">{stepError}</p>}
    </div>
  );
}
