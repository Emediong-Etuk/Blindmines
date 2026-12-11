"use client";

import dynamic from "next/dynamic";
import { LazyMotion } from "framer-motion";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccountContext, INITIAL_STEPS, type AccountState } from "./account-ctx";
import { ToastProvider } from "./toast";

const WalletRoot = dynamic(() => import("./wallet-root"), { ssr: false });
const motionFeatures = () => import("./motion-features").then((r) => r.default);

/** Pages that act with an account load the wallet stack straight away; the others on the visitor's first input. */
const EAGER = /^\/(play|lab|verify\/)/;
const INTENT = ["pointerdown", "keydown", "touchstart"] as const;

export function Providers({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [load, setLoad] = useState(false);
  const [real, setReal] = useState<AccountState | null>(null);
  const realRef = useRef<AccountState | null>(null);
  const waiters = useRef<((v: AccountState) => void)[]>([]);

  const onValue = useCallback((v: AccountState) => {
    realRef.current = v;
    setReal(v);
    const w = waiters.current;
    waiters.current = [];
    for (const f of w) f(v);
  }, []);

  useEffect(() => {
    if (load) return;
    const go = () => setLoad(true);
    // A returning visitor (guest burner or chosen wallet) should see their account in the header without a click.
    if ((path && EAGER.test(path)) || localStorage.getItem("bm:mode")) {
      const t = setTimeout(go, 0);
      return () => clearTimeout(t);
    }
    const opts = { capture: true, passive: true } as const;
    for (const e of INTENT) window.addEventListener(e, go, opts);
    return () => {
      for (const e of INTENT) window.removeEventListener(e, go, opts);
    };
  }, [path, load]);

  // Until the stack is here, actions wait for it (and request it), then run on the real account.
  const standIn = useMemo<AccountState>(() => {
    const whenReal = () =>
      realRef.current
        ? Promise.resolve(realRef.current)
        : new Promise<AccountState>((resolve) => {
            waiters.current.push(resolve);
            setLoad(true);
          });
    return {
      loaded: false,
      mode: null,
      steps: INITIAL_STEPS,
      ready: false,
      walletConnected: false,
      chainOk: false,
      ctx: () => undefined,
      startGuest: async (t) => (await whenReal()).startGuest(t),
      chooseWallet: () => void whenReal().then((v) => v.chooseWallet()),
      signOutGuest: async () => (await whenReal()).signOutGuest(),
      topUp: async (t) => (await whenReal()).topUp(t),
      openConnect: () => void whenReal().then((v) => v.openConnect()),
      openAccount: () => void whenReal().then((v) => v.openAccount()),
      openChain: () => void whenReal().then((v) => v.openChain()),
    };
  }, []);

  // Memoised so state changes here never re-render the wallet tree (it pushes its own updates up).
  const root = useMemo(() => (load ? <WalletRoot onValue={onValue} /> : null), [load, onValue]);

  return (
    <LazyMotion features={motionFeatures} strict>
      <ToastProvider>
        <AccountContext.Provider value={real ?? standIn}>{children}</AccountContext.Provider>
        {root}
      </ToastProvider>
    </LazyMotion>
  );
}
