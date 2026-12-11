import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";
import { Providers } from "@/components/providers";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { TourRunner } from "@/components/tour";

export const metadata: Metadata = {
  title: { default: "Blind Mines — provably sealed Mines on Zama FHEVM", template: "%s · Blind Mines" },
  description:
    "A 5×5 Mines game whose board is encrypted on-chain with Zama FHE. Nobody can see the mines — not the player, not the house — until the round is over. Then anyone can verify it.",
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  openGraph: { title: "Blind Mines", description: "Sealed boards. Verifiable outcomes. On Zama FHEVM (Sepolia).", type: "website" },
};

export const viewport: Viewport = { themeColor: "#07090D", width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Reading request headers makes every page dynamic, which the per-request CSP nonce (src/proxy.ts) requires.
  await headers();
  return (
    <html lang="en">
      <body>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded focus:bg-mint focus:px-3 focus:py-2 focus:text-bg"
        >
          Skip to content
        </a>
        <Providers>
          <SiteHeader />
          <main id="main" className="mx-auto w-full max-w-6xl px-4 pb-24 pt-6 sm:px-6">
            {children}
          </main>
          <SiteFooter />
          <TourRunner />
        </Providers>
      </body>
    </html>
  );
}
