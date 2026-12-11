"use client";

import "@rainbow-me/rainbowkit/styles.css";
import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider, createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";
import { sepolia } from "wagmi/chains";
import { RainbowKitProvider, darkTheme, getDefaultConfig } from "@rainbow-me/rainbowkit";
import { RPC_URL, WALLETCONNECT_PROJECT_ID } from "@/lib/config";
import { AccountProvider } from "./account";
import { useAccountCtx, type AccountState } from "./account-ctx";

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

/**
 * The wallet stack, loaded on demand by `providers.tsx`. It renders no page content: it hosts RainbowKit's modals
 * and hands the live account state up to the light context every page reads.
 */
export default function WalletRoot({ onValue }: { onValue: (v: AccountState) => void }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: 1 } } }));
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={qc}>
        <RainbowKitProvider
          initialChain={sepolia}
          theme={darkTheme({ accentColor: "#4FF3D2", accentColorForeground: "#07090D", borderRadius: "medium" })}
        >
          <AccountProvider>
            <Bridge onValue={onValue} />
          </AccountProvider>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

function Bridge({ onValue }: { onValue: (v: AccountState) => void }) {
  const v = useAccountCtx();
  useEffect(() => onValue(v), [v, onValue]);
  return null;
}
