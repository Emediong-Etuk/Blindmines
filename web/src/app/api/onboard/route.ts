import { parseEther } from "viem";
import { UNIT } from "@blind-mines/shared";
import { killSwitch, serverEnv } from "@/server/env";
import { err, json, log, OnboardBody, readJson } from "@/server/http";
import { clientIp, LimitsUnavailable, limiters, releaseBudget, reserveBudget } from "@/server/limits";
import { ethGrant, grant, GrantError } from "@/server/sponsor";
import { verifyTurnstile } from "@/server/turnstile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Guest onboarding: Turnstile → per-address/IP limits → global daily ETH budget → sponsor sends ETH and wraps
 * 1,000 cUSDT straight to the guest. Returns tx hashes. Kill switch: ONBOARD_DISABLED=1.
 */
export async function POST(req: Request) {
  if (killSwitch()) return err(503, "Onboarding is paused. Connect your own wallet instead.");
  let body;
  try {
    body = OnboardBody.parse(await readJson(req));
  } catch {
    return err(400, "Invalid request.");
  }
  const ip = clientIp(req);
  try {
    if (!(await verifyTurnstile(body.turnstileToken, ip, "onboard"))) return err(403, "Human check failed. Please retry.");
    const perAddress = limiters.onboardPerAddress();
    const [a, i] = await Promise.all([perAddress.limit(body.address), limiters.onboardPerIp().limit(ip)]);
    if (!a.success) return err(429, "This address was already funded in the last 24 h.");
    if (!i.success) return err(429, "Too many guest wallets from your network today. Try tomorrow or connect a wallet.");

    const eth = ethGrant();
    const cap = parseEther(serverEnv().ONBOARD_DAILY_ETH_BUDGET);
    if (!(await reserveBudget("eth", eth, cap))) {
      await perAddress.resetUsedTokens(body.address);
      return err(503, "Today's guest budget is used up. Connect your own wallet.");
    }
    try {
      const cusdtUnits = BigInt(serverEnv().GUEST_CUSDT_GRANT) * UNIT;
      const hashes = await grant(body.address, { eth, cusdtUnits });
      log("onboard.ok", { address: body.address, hashes });
      return json({ ok: true, txs: hashes });
    } catch (e) {
      const sent = e instanceof GrantError ? e.sent : {};
      log("onboard.fail", { address: body.address, sent, error: (e as Error).message.slice(0, 200) });
      if (e instanceof GrantError && e.nothingSent) {
        // Nothing went out: give the budget and this address's allowance back so "retry" really works.
        await releaseBudget("eth", eth);
        await perAddress.resetUsedTokens(body.address);
        return err(502, "Funding transaction failed. Please retry in a minute.");
      }
      // Part of the grant was sent (and spent): keep the limits, report what arrived.
      return err(502, "Funding was only partly sent. Use “Top up gas” later or connect your own wallet.", { txs: sent });
    }
  } catch (e) {
    if (e instanceof LimitsUnavailable) return err(503, "Onboarding is not configured on this deployment.");
    log("onboard.error", { error: (e as Error).message.slice(0, 200) });
    return err(500, "Unexpected error.");
  }
}
