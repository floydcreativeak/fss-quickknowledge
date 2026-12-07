import { expect, test, type Page } from "@playwright/test";

const ROUTES = ["", "map", "practice", "practice?tab=map", "practice?tab=print", "aircraft", "terrain", "reference"];
const DISCLAIMER = "Unofficial study aid. Not for operational use.";

async function noHorizontalScroll(page: Page) {
  const [sw, w] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(sw, "page must not scroll sideways").toBeLessThanOrEqual(w);
}

async function smallTargets(page: Page) {
  return page.evaluate(() => {
    const bad: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("a[href], button, input, select")) {
      // Visually hidden inputs are operated through their label: measure the label.
      const target = el.tagName === "INPUT" && el.closest("label") ? el.closest("label")! : el;
      const r = target.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || s.visibility === "hidden" || target.classList.contains("sr-only")) continue;
      if (el.closest(".maplibregl-ctrl-attrib, .sources")) continue; // inline text links in running text
      if (r.height < 44 && r.width < 44) bad.push(`${el.tagName} "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return bad;
  });
}

for (const r of ROUTES) {
  test(`/${r || "home"}: navigation, disclaimer on Home only, no sideways scroll, touch targets`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`#/${r}`);
    // Per the owner, the disclaimer is on Home (and printouts), not on every screen.
    if (!r) await expect(page.locator(".page .disclaimer")).toContainText(DISCLAIMER);
    else await expect(page.locator(".disclaimer")).toHaveCount(0);
    const w = info.project.use.viewport!.width, h = info.project.use.viewport!.height;
    if (w >= 1024) await expect(page.locator(".sidebar")).toBeInViewport();
    else if (h <= 500 && w > h) {
      // Phones in landscape: no title bar or bottom menu, a round menu button instead.
      await expect(page.locator(".menu-fab")).toBeVisible();
      await expect(page.locator(".bottom-nav")).toBeHidden();
      await expect(page.locator(".topbar")).toBeHidden();
    } else if (w >= 768) await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
    else {
      await expect(page.locator(".bottom-nav")).toBeVisible();
      await expect(page.locator(".topbar")).toBeHidden();
    }
    await noHorizontalScroll(page);
    expect(await smallTargets(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("tablet portrait menu opens and navigates", async ({ page }, info) => {
  const w = info.project.use.viewport!.width;
  test.skip(w < 768 || w >= 1024, "drawer layout only");
  await page.goto("#/");
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.locator(".sidebar").getByRole("link", { name: "Reference" }).click();
  await expect(page.getByRole("heading", { name: "Reference" })).toBeVisible();
  await expect(page.locator(".sidebar")).toBeHidden();
});

test("phone bottom menu: five equal items spanning the full width", async ({ page }, info) => {
  test.skip(info.project.use.viewport!.width >= 768, "phones only");
  await page.goto("#/");
  const boxes = await page.locator(".bottom-nav a").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, w: r.width })));
  expect(boxes).toHaveLength(5);
  const vw = page.viewportSize()!.width;
  for (const b of boxes) expect(Math.abs(b.w - vw / 5)).toBeLessThan(1.5);
  expect(boxes[0].x).toBeLessThan(1);
  expect(boxes[4].x + boxes[4].w).toBeGreaterThan(vw - 1);
});

test("landscape phone: the round menu button opens the menu", async ({ page }, info) => {
  const { width: w, height: h } = info.project.use.viewport!;
  test.skip(!(h <= 500 && w > h && w < 1024), "phones in landscape only");
  await page.goto("#/reference");
  await page.locator(".menu-fab").click();
  await page.locator(".sidebar").getByRole("link", { name: "Aircraft" }).click();
  await expect(page.getByRole("heading", { name: "Aircraft", level: 1 })).toBeVisible();
  // The page starts below the button.
  const fab = (await page.locator(".menu-fab").boundingBox())!;
  const head = (await page.getByRole("heading", { name: "Aircraft", level: 1 }).boundingBox())!;
  expect(head.y).toBeGreaterThan(fab.y + fab.height - 1);
});

test("printouts carry the disclaimer", async ({ page }) => {
  await page.goto("#/reference");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".print-disclaimer")).toBeVisible();
  await expect(page.locator(".print-disclaimer")).toHaveText(DISCLAIMER);
});

test("theme switch cycles device → light → dark and changes colours", async ({ page }) => {
  await page.goto("#/");
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const btn = page.getByRole("button", { name: /^Theme:/ }).filter({ visible: true }).first();
  await btn.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await bg()).toBe("rgb(255, 255, 255)");
  await btn.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await bg()).toBe("rgb(25, 25, 25)");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("works when browser storage throws", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } });
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("#/");
  await expect(page.getByText("progress will not be saved")).toBeVisible();
  await page.getByRole("button", { name: /^Theme:/ }).filter({ visible: true }).first().click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(errors).toEqual([]);
});

test("keyboard focus never lands in the closed menu drawer", async ({ page }, info) => {
  test.skip(info.project.use.viewport!.width >= 1024, "sidebar is always shown on wide screens");
  await page.goto("#/");
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest(".sidebar"))).toBe(false);
  }
});

test("home page offers to save the site for faster loading", async ({ page }) => {
  await page.goto("#/");
  await expect(page.getByRole("heading", { name: "Faster loading" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save the site on this device" })).toBeVisible();
  await expect(page.getByText(/Include Chart Supplement pages/)).toBeVisible();
});

test("home page suggests how to install the app on this device", async ({ browser }) => {
  const ctx = await browser.newContext({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1", viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto("/fss-quickknowledge/#/");
  await expect(page.getByRole("heading", { name: "Install App" })).toBeVisible();
  await page.getByRole("button", { name: "Show me how" }).click();
  const sheet = page.getByRole("dialog", { name: "Install on iPhone or iPad" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText("Add to Home Screen").first()).toBeVisible();
  const box = await sheet.boundingBox();
  expect(box!.y + box!.height).toBeGreaterThan(840); // slides up from the bottom on phones
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await ctx.close();
});
