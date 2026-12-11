import { parseEther } from "viem";
import { killSwitch, serverEnv } from "@/server/env";
import { err, json, log, OnboardBody, readJson } from "@/server/http";
import { clientIp, LimitsUnavailable, limiters, releaseBudget, reserveBudget } from "@/server/limits";
import { ethGrant, grant, GrantError, sponsor } from "@/server/sponsor";
import { verifyTurnstile } from "@/server/turnstile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Gas top-up for guests running low. Same protections as /api/onboard; only when balance < half a grant. */
export async function POST(req: Request) {
  if (killSwitch()) return err(503, "Top-ups are paused.");
  let body;
  try {
    body = OnboardBody.parse(await readJson(req));
  } catch {
    return err(400, "Invalid request.");
  }
  const ip = clientIp(req);
  try {
    if (!(await verifyTurnstile(body.turnstileToken, ip, "topup"))) return err(403, "Human check failed. Please retry.");
    const eth = ethGrant();
    const bal = await sponsor().pc.getBalance({ address: body.address });
    if (bal >= eth / 2n) return err(409, "You still have enough Sepolia ETH for many rounds.");
    const perAddress = limiters.topupPerAddress();
    const [a, i] = await Promise.all([perAddress.limit(body.address), limiters.topupPerIp().limit(ip)]);
    if (!a.success || !i.success) return err(429, "Top-up limit reached for today.");
    if (!(await reserveBudget("eth", eth, parseEther(serverEnv().ONBOARD_DAILY_ETH_BUDGET))))
      return err(503, "Today's budget is used up.");
    try {
      const hashes = await grant(body.address, { eth, cusdtUnits: 0n });
      log("topup.ok", { address: body.address, hashes });
      return json({ ok: true, txHash: hashes.eth });
    } catch (e) {
      const sent = e instanceof GrantError ? e.sent : {};
      log("topup.fail", { sent, error: (e as Error).message.slice(0, 200) });
      if (e instanceof GrantError && e.nothingSent) {
        await releaseBudget("eth", eth);
        await perAddress.resetUsedTokens(body.address);
        return err(502, "Top-up transaction failed. Please retry.");
      }
      return err(502, "The top-up was sent but not yet confirmed. Check your balance in a minute.", { txs: sent });
    }
  } catch (e) {
    if (e instanceof LimitsUnavailable) return err(503, "Top-ups are not configured on this deployment.");
    return err(500, "Unexpected error.");
  }
}
