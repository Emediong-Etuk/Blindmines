"use client";

import "@rainbow-me/rainbowkit/styles.css";
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider, createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";
import { sepolia } from "wagmi/chains";
import { RainbowKitProvider, darkTheme, getDefaultConfig } from "@rainbow-me/rainbowkit";
import { RPC_URL, WALLETCONNECT_PROJECT_ID } from "@/lib/config";
import { AccountProvider } from "./account";
import { ToastProvider } from "./toast";

const wagmiConfig = WALLETCONNECT_PROJECT_ID
  ? getDefaultConfig({
      appName: "Blind Mines",
      projectId: WALLETCONNECT_PROJECT_ID,
      chains: [sepolia],
      transports: { [sepolia.id]: http(RPC_URL) },
      ssr: true,
    })
  : createConfig({
      chains: [sepolia],
      connectors: [injected()],
      transports: { [sepolia.id]: http(RPC_URL) },
      ssr: true,
    });

export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: 1 } } }));
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={qc}>
        <RainbowKitProvider
          initialChain={sepolia}
          theme={darkTheme({ accentColor: "#4FF3D2", accentColorForeground: "#07090D", borderRadius: "medium" })}
        >
          <ToastProvider>
            <AccountProvider>{children}</AccountProvider>
          </ToastProvider>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
