import { expect, test } from "@playwright/test";

const PAGES = ["/", "/play", "/verify", "/verify/1", "/lab", "/how-it-works", "/videos"];

for (const path of PAGES) {
  test(`${path} renders with a heading and no uncaught errors`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const res = await page.goto(path, { waitUntil: "domcontentloaded" });
    expect(res?.status()).toBe(200);
    await expect(page.locator("h1").first()).toBeVisible();
    await page.waitForTimeout(1_000);
    expect(errors).toEqual([]);
  });
}

test("security headers and a per-request CSP nonce", async ({ request }) => {
  const a = await request.get("/");
  const b = await request.get("/");
  const csp = a.headers()["content-security-policy"];
  expect(csp).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toContain("'unsafe-eval'");
  expect(csp?.match(/nonce-([^']+)/)?.[1]).not.toBe(b.headers()["content-security-policy"]?.match(/nonce-([^']+)/)?.[1]);
  expect(a.headers()["x-frame-options"]).toBe("DENY");
  expect(a.headers()["x-content-type-options"]).toBe("nosniff");
  expect(a.headers()["strict-transport-security"]).toContain("max-age=");
  expect(a.headers()["x-powered-by"]).toBeUndefined();
});

test("skip link moves focus to the main content", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: /skip to/i });
  await expect(skip).toBeFocused();
  await skip.press("Enter");
  await expect(page).toHaveURL(/#main/);
});

test("the relayer proxy refuses endpoints the SDK does not use", async ({ request }) => {
  expect((await request.get("/api/relayer/11155111/v1/admin")).status()).toBe(404);
  expect((await request.get("/api/relayer/1/v2/keyurl")).status()).toBe(404);
});

test("onboarding refuses a request without a valid captcha", async ({ request }) => {
  const r = await request.post("/api/onboard", { data: { address: "0x000000000000000000000000000000000000dEaD", turnstileToken: "nope" } });
  expect([400, 403, 503]).toContain(r.status());
  const bad = await request.post("/api/onboard", { data: { address: "not-an-address", turnstileToken: "x" } });
  expect(bad.status()).toBe(400);
});
