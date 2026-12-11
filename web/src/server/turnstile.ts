import "server-only";
import { isProd, serverEnv } from "./env";

/** Server-side Cloudflare Turnstile verification. Outside production with no secret, only the "dev" token passes. */
export async function verifyTurnstile(token: string, ip: string, action?: string): Promise<boolean> {
  const secret = serverEnv().TURNSTILE_SECRET_KEY;
  if (!secret) return !isProd() && token === "dev";
  const body = new URLSearchParams({ secret, response: token });
  if (ip && ip !== "unknown") body.set("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
  if (!res.ok) return false;
  const j = (await res.json()) as { success: boolean; action?: string };
  return j.success && (!action || !j.action || j.action === action);
}
