import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const PAGES = ["/", "/play", "/verify", "/verify/1", "/lab", "/how-it-works", "/videos"];

for (const path of PAGES) {
  test(`axe: ${path} has no serious or critical violations (WCAG 2.1 AA)`, async ({ page }, info) => {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    await page.waitForTimeout(800);
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    await info.attach("axe.json", { body: JSON.stringify(r.violations, null, 2), contentType: "application/json" });
    expect(bad.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} × ${v.nodes[0]?.target.join(" ")}`)).toEqual([]);
  });
}
