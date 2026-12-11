#!/usr/bin/env node
/**
 * Records the README GIF: a real guest Quick round on Sepolia, through the real UI. The wait for the transaction and
 * decryption is sped up in post, and a banner on screen says so while it is. Nothing is mocked.
 *
 *   node scripts/record-gif.mjs http://localhost:3000   → docs/media/quick-round.gif (+ .json with the timings)
 *
 * Frames are screenshots (8 fps; one per 10 frame-intervals during the wait), assembled with the system ffmpeg.
 * PW_CHROMIUM_PATH optionally points at a Chromium binary.
 */
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BASE = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const OUT = path.resolve(import.meta.dirname, "../../docs/media");
const SPEED = 10;
const TX = 240_000;
fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bm-gif-"));

const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
const page = await ctx.newPage();
const t0 = Date.now();
const at = () => (Date.now() - t0) / 1000;
const FPS = 8;
let frame = 0;
let every = 1000 / FPS; // ms between frames; SPEED× longer during the wait
let recording = false;
async function recorder() {
  while (recording) {
    const next = Date.now() + every;
    await page.screenshot({ path: path.join(tmp, `f${String(frame++).padStart(5, "0")}.jpg`), type: "jpeg", quality: 85 }).catch(() => {});
    await new Promise((r) => setTimeout(r, Math.max(0, next - Date.now())));
  }
}

// 1. Guest onboarding (cut from the GIF).
await page.goto(`${BASE}/play`);
await page.locator("[data-tour=play-guest]").first().click();
await page.getByText("Encrypted balance").waitFor({ timeout: TX });
await page.getByText("Finishing setup…").waitFor({ state: "hidden", timeout: TX });
if (await page.getByText("Funding the guest wallet failed").isVisible()) throw new Error("guest funding failed (rate limit or sponsor balance)");
await page.getByRole("radio", { name: "Quick (1 tx)" }).click();
await page.getByRole("button", { name: /^CALM/ }).click(); // 1/8 mines: a 2-tile round survives 77 % of the time
await page.waitForTimeout(1500);

// 2. Pick 3 tiles and play (normal speed).
recording = true;
const rec = recorder();
const tStart = at();
for (const n of [7, 13]) {
  await page.getByRole("button", { name: new RegExp(`^Tile ${n} \\(`) }).click();
  await page.waitForTimeout(500);
}
await page.waitForTimeout(600);
await page.getByRole("button", { name: /^Play \d tiles? ·/ }).click();
const tClick = at();

// 3. The wait (sped up in post, labelled on screen).
await page.evaluate((speed) => {
  const b = document.createElement("div");
  b.id = "bm-gif-banner";
  b.textContent = `⏩ ${speed}× while Sepolia confirms the transaction and the result is decrypted (real, not mocked)`;
  Object.assign(b.style, { position: "fixed", left: "50%", bottom: "16px", transform: "translateX(-50%)", zIndex: 99, padding: "8px 14px", borderRadius: "10px", background: "rgba(7,9,13,.9)", color: "#4FF3D2", font: "600 14px system-ui", border: "1px solid #4FF3D2" });
  document.body.appendChild(b);
}, SPEED);
every = (1000 / FPS) * SPEED;
// Wait for the round to start (approval / encrypting / sealing), then for the button to come back.
await page.getByRole("button", { name: /^Approving|^Encrypting|^Sealing/ }).waitFor({ timeout: 30_000 });
await page.getByRole("button", { name: /^Pick tiles, then play|^Play \d tiles? ·/ }).waitFor({ timeout: TX });
if (/HTTP request failed|reverted|unknown account/i.test(await page.locator("body").innerText())) throw new Error("the round failed; not writing a GIF");
await page.waitForTimeout(800);
every = 1000 / FPS;
await page.evaluate(() => document.getElementById("bm-gif-banner")?.remove());
const tResult = at();
await page.waitForTimeout(4500);
const tEnd = at();

recording = false;
await rec;
await ctx.close();
await browser.close();

const gif = path.join(OUT, "quick-round.gif");
const filter = "scale=640:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=64:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle";
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", path.join(tmp, "f%05d.jpg"), "-filter_complex", filter, gif]);
fs.rmSync(tmp, { recursive: true, force: true });
const timings = { recordedAt: new Date().toISOString(), site: BASE, waitSeconds: +(tResult - tClick).toFixed(1), speedUp: SPEED, gifSeconds: +(frame / FPS).toFixed(1), frames: frame };
fs.writeFileSync(path.join(OUT, "quick-round.json"), JSON.stringify(timings, null, 2) + "\n");
console.log(timings, gif, `${(fs.statSync(gif).size / 1024).toFixed(0)} KiB`);
