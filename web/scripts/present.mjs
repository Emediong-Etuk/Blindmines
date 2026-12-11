#!/usr/bin/env node
/**
 * Presentation mode: drives the live site at a readable pace in a visible browser so a person can
 * screen-record it (docs/VIDEO_SCRIPTS.md). It clicks the real UI and sends real Sepolia
 * transactions through the guest wallet; nothing is mocked.
 *
 *   pnpm --filter web exec playwright install chromium   # once, on your own computer
 *   pnpm --filter web present https://your-site.example   # or http://localhost:3000
 *
 * Env: PRESENT_PACE (ms between steps, default 1800), PRESENT_ONLY=quick|classic|tour (one segment).
 * If the site shows a Turnstile check, tick it yourself; the script waits for you.
 */
import { chromium } from "@playwright/test";

const BASE = (process.argv[2] ?? process.env.PRESENT_URL ?? "http://localhost:3000").replace(/\/$/, "");
const PACE = Number(process.env.PRESENT_PACE ?? 1800);
const ONLY = process.env.PRESENT_ONLY;
const TX = 180_000; // a Sepolia transaction plus decryption can take a while

const headless = process.env.PRESENT_HEADLESS === "1"; // for automated checks only
const browser = await chromium.launch({
  headless,
  slowMo: 120,
  args: ["--window-size=1440,900"],
  ...(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {}),
});
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const beat = (k = 1) => page.waitForTimeout(PACE * k);
const say = (s) => console.log(`[present] ${s}`);

async function scrollThrough(steps = 4) {
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, 420);
    await beat(0.8);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  await beat();
}

async function guest() {
  say("home → Play instantly");
  await page.goto(BASE);
  await beat(2);
  const playBtn = page.getByRole("button", { name: /Play$|Play \d tile|Pick tiles/ });
  if (!(await page.getByText("Encrypted balance").isVisible().catch(() => false))) {
    await page.locator("[data-tour=play-guest]").first().click();
  }
  await page.waitForURL(/\/play/, { timeout: TX }).catch(() => page.goto(`${BASE}/play`));
  say("waiting for the guest wallet to be funded (tick the captcha if shown)");
  await page.getByText("Encrypted balance").waitFor({ timeout: TX });
  await page.getByText("Finishing setup…").waitFor({ state: "hidden", timeout: TX });
  await beat(2);
  return playBtn;
}

async function tiles(nums) {
  for (const n of nums) {
    await page.getByRole("button", { name: new RegExp(`^Tile ${n} \\(`) }).click();
    await beat(0.5);
  }
}

async function quick() {
  await guest();
  say("Quick round: 3 tiles, 1 transaction");
  await page.getByRole("radio", { name: "Quick (1 tx)" }).click();
  await beat();
  await tiles([7, 13, 19]);
  await beat();
  await page.getByRole("button", { name: /^Play \d tiles? ·/ }).click();
  await page.getByRole("button", { name: /^Pick tiles, then play|^Play \d tiles? ·/ }).waitFor({ timeout: TX });
  await page.locator("[data-tour=cashout]").scrollIntoViewIfNeeded();
  await beat(4);
}

async function classic() {
  await guest();
  say("Classic round: bet + open 1, reveal 1 more, cash out");
  await page.getByRole("radio", { name: "Classic" }).click();
  await beat();
  await tiles([1]);
  await page.getByRole("button", { name: /^Bet .* cUSDT/ }).click();
  const cash = page.getByRole("button", { name: /^Cash out|^Cancel \(refund\)/ });
  await cash.waitFor({ timeout: TX });
  await page.getByRole("button", { name: /^Cash out [0-9]/ }).waitFor({ timeout: TX }).catch(() => {});
  await beat(2);
  if (await cash.isVisible().catch(() => false)) {
    await tiles([25]);
    await page.getByRole("button", { name: /^Reveal \d/ }).click();
    await page.getByRole("button", { name: /^Reveal|^Select tiles/ }).or(page.getByRole("button", { name: /^Bet / })).first().waitFor({ timeout: TX });
    await beat(2);
  }
  const out = page.getByRole("button", { name: /^Cash out [0-9]/ });
  if (await out.isVisible().catch(() => false)) {
    say("cash out");
    await out.click();
    await page.getByRole("button", { name: /^Bet .* cUSDT/ }).waitFor({ timeout: TX });
  } else {
    say("mine hit: the round settled automatically");
  }
  await beat(4);
}

async function tour() {
  say("/verify");
  await page.goto(`${BASE}/verify`);
  await beat(3);
  await scrollThrough(5);
  say("/lab");
  await page.goto(`${BASE}/lab`);
  await beat(3);
  await scrollThrough(4);
  say("/how-it-works");
  await page.goto(`${BASE}/how-it-works`);
  await beat(3);
  await scrollThrough(6);
}

try {
  if (!ONLY || ONLY === "quick") await quick();
  if (!ONLY || ONLY === "classic") await classic();
  if (!ONLY || ONLY === "tour") await tour();
  say("done; close the window to finish");
  if (!headless) await page.waitForEvent("close", { timeout: 0 });
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
}
