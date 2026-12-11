"use client";

import { AnimatePresence, motion } from "framer-motion";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

type Kind = "info" | "success" | "error";
type Toast = { id: number; kind: Kind; text: string; href?: string };
type Ctx = { push: (kind: Kind, text: string, href?: string) => void };

const ToastContext = createContext<Ctx>({ push: () => {} });
let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((kind: Kind, text: string, href?: string) => {
    const id = nextId++;
    setToasts((t) => [...t.slice(-3), { id, kind, text, href }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 9000 : 5000);
  }, []);
  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(92vw,380px)] flex-col gap-2">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              role={t.kind === "error" ? "alert" : "status"}
              className={`pointer-events-auto rounded-lg border px-4 py-3 text-sm shadow-lg backdrop-blur ${
                t.kind === "error"
                  ? "border-coral/40 bg-coral/10 text-coral"
                  : t.kind === "success"
                    ? "border-gem/40 bg-gem/10 text-gem"
                    : "border-white/10 bg-surface-2/90 text-ink"
              }`}
            >
              {t.text}
              {t.href && (
                <a className="ml-2 underline underline-offset-2" href={t.href} target="_blank" rel="noreferrer">
                  view tx
                </a>
              )}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
