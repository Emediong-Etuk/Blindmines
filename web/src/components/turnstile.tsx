"use client";

import { useEffect, useRef } from "react";
import { TURNSTILE_SITE_KEY } from "@/lib/config";

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string;
      remove: (id: string) => void;
      reset: (id: string) => void;
    };
  }
}

const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<void> | null = null;
function load(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  loading ??= new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = SRC;
    s.async = true;
    s.onload = () => res();
    s.onerror = () => rej(new Error("Turnstile failed to load"));
    document.head.appendChild(s);
  });
  return loading;
}

/**
 * Cloudflare Turnstile (invisible/managed). Without a site key (local dev) it reports the token "dev";
 * the server only accepts that when TURNSTILE_SECRET_KEY is unset outside production.
 */
export function Turnstile({ onToken, action }: { onToken: (t: string) => void; action: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) {
      onToken("dev");
      return;
    }
    let id: string | undefined;
    load()
      .then(() => {
        if (!ref.current || !window.turnstile) return;
        id = window.turnstile.render(ref.current, {
          sitekey: TURNSTILE_SITE_KEY,
          action,
          theme: "dark",
          size: "flexible",
          callback: (t: string) => onToken(t),
        });
      })
      .catch(() => onToken(""));
    return () => {
      if (id && window.turnstile) window.turnstile.remove(id);
    };
  }, [action, onToken]);
  return <div ref={ref} className="min-h-[65px]" />;
}
