import { parseEther } from "viem";
import { killSwitch, serverEnv } from "@/server/env";
import { err, json, log, OnboardBody, readJson } from "@/server/http";
import { clientIp, LimitsUnavailable, limiters, releaseBudget, reserveBudget } from "@/server/limits";
import { grant, GrantError } from "@/server/sponsor";
import { verifyTurnstile } from "@/server/turnstile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Lab attacker grant: a fresh browser burner gets gas and EXACTLY 1 unit (0.000001) of cUSDT. 3 runs/IP/day. */
const LAB_ETH = parseEther("0.006");

export async function POST(req: Request) {
  if (killSwitch()) return err(503, "The live lab is paused. The recorded Sepolia replay is shown below.");
  let body;
  try {
    body = OnboardBody.parse(await readJson(req));
  } catch {
    return err(400, "Invalid request.");
  }
  const ip = clientIp(req);
  try {
    if (!(await verifyTurnstile(body.turnstileToken, ip, "lab"))) return err(403, "Human check failed.");
    const perLabWallet = limiters.onboardPerAddress();
    const [i, a] = await Promise.all([limiters.labPerIp().limit(ip), perLabWallet.limit(`lab:${body.address}`)]);
    if (!i.success) return err(429, "You ran the live attack 3 times today. The recorded replay is below.");
    if (!a.success) return err(429, "This lab wallet was already funded.");
    if (!(await reserveBudget("eth", LAB_ETH, parseEther(serverEnv().ONBOARD_DAILY_ETH_BUDGET)))) return err(503, "Today's budget is used up.");
    try {
      const txs = await grant(body.address, { eth: LAB_ETH, cusdtUnits: 1n });
      log("lab.ok", { address: body.address, txs });
      return json({ ok: true, txs });
    } catch (e) {
      const sent = e instanceof GrantError ? e.sent : {};
      log("lab.fail", { sent, error: (e as Error).message.slice(0, 200) });
      if (e instanceof GrantError && e.nothingSent) {
        await releaseBudget("eth", LAB_ETH);
        await perLabWallet.resetUsedTokens(`lab:${body.address}`);
        return err(502, "Funding failed. Please retry.");
      }
      return err(502, "Funding was only partly sent. Start a new live run.", { txs: sent });
    }
  } catch (e) {
    if (e instanceof LimitsUnavailable) return err(503, "The live lab is not configured on this deployment.");
    return err(500, "Unexpected error.");
  }
}
