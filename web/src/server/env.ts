import "server-only";
import { z } from "zod";

/** A private key, with or without `0x` (MetaMask exports it without), surrounding spaces ignored. */
const privateKey = z
  .string()
  .transform((v) => v.trim())
  .transform((v) => (v.startsWith("0x") ? v : `0x${v}`))
  .pipe(z.string().regex(/^0x[0-9a-fA-F]{64}$/, "must be a 32-byte hex private key"));

/** Server-only configuration. Validated on first use; never imported by client code (enforced by `server-only`). */
const schema = z.object({
  SEPOLIA_RPC_URL: z.string().url().default("https://ethereum-sepolia-rpc.publicnode.com"),
  SPONSOR_PK: privateKey.optional(),
  LAB_ATTACKER_PK: privateKey.optional(),
  RELAYER_API_KEY: z.string().optional(),
  RELAYER_URL: z.string().url().default("https://relayer.testnet.zama.org"),
  GUEST_ETH_GRANT: z.string().default("0.002"),
  GUEST_CUSDT_GRANT: z.coerce.number().int().positive().max(1_000_000).default(1000),
  ONBOARD_DAILY_ETH_BUDGET: z.string().default("0.05"),
  ONBOARD_MAX_PER_IP_PER_DAY: z.coerce.number().int().positive().default(5),
  ONBOARD_DISABLED: z.enum(["0", "1", "true", "false"]).default("0"),
  UPSTASH_REDIS_REST_URL: z.string().url().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional(),
  TURNSTILE_SECRET_KEY: z.string().optional(),
  NODE_ENV: z.string().default("development"),
});

let cached: z.infer<typeof schema> | undefined;
export function serverEnv() {
  // An empty variable (e.g. `RELAYER_URL=` copied from .env.example) means "not set", so defaults apply.
  cached ??= schema.parse(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== "")));
  return cached;
}

export const isProd = () => serverEnv().NODE_ENV === "production";
export const killSwitch = () => ["1", "true"].includes(serverEnv().ONBOARD_DISABLED);
