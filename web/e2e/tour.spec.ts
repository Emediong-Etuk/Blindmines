import { expect, test } from "@playwright/test";

test("the judge tour walks across pages and finishes", async ({ page, isMobile }) => {
  await page.goto("/");
  if (isMobile) {
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /tour/i }).click();
  } else {
    await page.getByRole("button", { name: "Take the tour" }).click();
  }
  const pop = page.locator(".driver-popover");
  const seen: string[] = [];
  for (let i = 0; i < 20; i++) {
    await expect(pop).toBeVisible({ timeout: 10_000 });
    const progress = (await pop.locator(".driver-popover-progress-text").textContent()) ?? "";
    seen.push(`${new URL(page.url()).pathname} ${progress}`);
    const next = pop.locator(".driver-popover-next-btn");
    const label = (await next.textContent()) ?? "";
    await next.click();
    if (/Done/.test(label)) {
      expect(progress).toMatch(/(\d+) \/ \1$/); // "Done" only on the last step
      break;
    }
    await expect(pop.locator(".driver-popover-progress-text")).not.toHaveText(progress, { timeout: 10_000 });
  }
  await expect(pop).toBeHidden();
  const total = Number(seen[0].split(" / ").pop());
  expect(total).toBeGreaterThan(5);
  expect(seen.at(-1)).toMatch(new RegExp(`${total} / ${total}$`));
  expect(seen).toHaveLength(total);
  expect(new Set(seen.map((s) => s.split(" ")[0]))).toEqual(new Set(["/", "/play", "/verify", "/lab", "/videos"]));
});
