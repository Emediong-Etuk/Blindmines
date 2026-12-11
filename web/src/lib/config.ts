import { getAddress, isAddress, type Address } from "viem";

/** Public, client-safe configuration. Every value here ends up in the browser bundle: never put secrets here. */
function addr(v: string | undefined): Address | undefined {
  return v && isAddress(v) ? getAddress(v) : undefined;
}

export const CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 11155111);
export const RPC_URL = process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
export const RPC_FALLBACK_URL = process.env.NEXT_PUBLIC_SEPOLIA_RPC_FALLBACK_URL || "https://rpc.sepolia.org";

export const ADDRESSES = {
  blindMines: addr(process.env.NEXT_PUBLIC_BLIND_MINES_ADDRESS),
  naiveMines: addr(process.env.NEXT_PUBLIC_NAIVE_MINES_ADDRESS),
  cUSDT: addr(process.env.NEXT_PUBLIC_CUSDT_ADDRESS) ?? ("0x4E7B06D78965594eB5EF5414c357ca21E1554491" as Address),
  usdt: "0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0" as Address,
  acl: "0xf0Ffdc93b7E186bC2f8CB3dAA75D86d1930A433D" as Address,
} as const;

/** First block to scan for game events (deployment block). */
export const DEPLOY_BLOCK = BigInt(process.env.NEXT_PUBLIC_DEPLOY_BLOCK ?? 0);

export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
export const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? "";
export const PITCH_VIDEO_URL = process.env.NEXT_PUBLIC_PITCH_VIDEO_URL ?? "";
export const TECH_VIDEO_URL = process.env.NEXT_PUBLIC_TECH_VIDEO_URL ?? "";
export const GITHUB_URL = process.env.NEXT_PUBLIC_GITHUB_URL ?? "https://github.com/emediong-etuk/blindmines";
export const X_POST_URL = process.env.NEXT_PUBLIC_X_POST_URL ?? "";

export const EXPLORER = "https://sepolia.etherscan.io";
export const txUrl = (h: string) => `${EXPLORER}/tx/${h}`;
export const addressUrl = (a: string) => `${EXPLORER}/address/${a}`;

/** Relayer requests go through our own proxy so a mainnet API key never reaches the browser. */
export const relayerProxyUrl = (origin: string) => `${origin}/api/relayer/${CHAIN_ID}`;

export const isDeployed = () => Boolean(ADDRESSES.blindMines);
