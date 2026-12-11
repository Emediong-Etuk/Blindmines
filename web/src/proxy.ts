import { NextRequest, NextResponse } from "next/server";

/**
 * Per-request CSP with a script nonce (Next.js 16 `proxy`, formerly middleware).
 * - script-src: nonce + strict-dynamic (Next inline bootstrap, Turnstile loader); 'wasm-unsafe-eval' for the FHE WASM.
 * - worker-src: the Zama SDK runs encryption in a module worker (self / blob:).
 * - connect-src: Sepolia RPCs, the Zama relayer goes through our own /api/relayer proxy ('self'), the public FHE
 *   key/CRS bucket the relayer's keyurl points to, and WalletConnect for RainbowKit.
 * - style-src keeps 'unsafe-inline' because framer-motion, driver.js and RainbowKit set style attributes.
 */
const CONNECT = [
  "'self'",
  // The Zama SDK's encrypt worker probes `fetch("data:…")` support; a data: URL can't send anything anywhere.
  "data:",
  "https://ethereum-sepolia-rpc.publicnode.com",
  "wss://ethereum-sepolia-rpc.publicnode.com",
  "https://rpc.sepolia.org",
  "https://zama-mpc-testnet-public-efd88e2b.s3.eu-west-1.amazonaws.com",
  "https://*.walletconnect.com",
  "wss://*.walletconnect.com",
  "https://*.walletconnect.org",
  "wss://*.walletconnect.org",
  "https://*.web3modal.org",
  "https://challenges.cloudflare.com",
];

function extraRpcOrigins(): string[] {
  const out: string[] = [];
  for (const u of [process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL, process.env.NEXT_PUBLIC_SEPOLIA_RPC_FALLBACK_URL]) {
    try {
      if (u) out.push(new URL(u).origin);
    } catch {
      /* ignore malformed */
    }
  }
  return out;
}

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";
  const csp = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' blob: data: https://i.ytimg.com https://*.walletconnect.com`,
    `font-src 'self'`,
    `connect-src ${[...CONNECT, ...extraRpcOrigins()].join(" ")}`,
    `worker-src 'self' blob:`,
    `frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com https://verify.walletconnect.com https://verify.walletconnect.org`,
    `media-src 'self' blob: https:`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    `upgrade-insecure-requests`,
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|webp|wasm|mp4)).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
