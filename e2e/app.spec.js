import { test, expect } from "@playwright/test";

const shots = "e2e/screenshots";

const CASE_IDS = {
  "Lumpy ladder": "flawed-hls",
  "Multi-DRM cbcs": "drm-dash",
  "Short live window": "live-hls",
  "Big Buck Bunny": "big-buck-bunny",
  "Angel One · Clear Key": "angel-one-clearkey",
  "Unified live": "unified-live",
};

async function openSample(page, title) {
  await page.goto(`/?example=${CASE_IDS[title]}`);
  await expect(page.locator(".diagnosis")).toBeVisible({ timeout: 30_000 });
}

test("home: hero, monitor, case library and keyboard shortcuts", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Is your stream healthy/ })).toBeVisible();
  await expect(page.locator(".monitor")).toBeVisible();
  await expect(page.locator(".starter-case")).toHaveCount(3);
  await expect(page.locator(".case")).toHaveCount(0);
  await page.screenshot({ path: `${shots}/01-home.png`, fullPage: true });
  await page.getByRole("button", { name: /More examples/ }).click();
  await expect(page.locator(".case")).toHaveCount(10);
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("/");
  await expect(page.locator("#stream-url")).toBeFocused();
});

test("offline sample: diagnosis, treatment plan, ladder, network ward, devices", async ({ page }) => {
  await openSample(page, "Lumpy ladder");
  await expect(page.locator(".diagnosis")).toContainText("stalls on 3G");
  await page.screenshot({ path: `${shots}/02-casefile.png`, fullPage: true });

  const first = page.locator(".finding").first();
  await first.locator(".check").check();
  await expect(page.locator(".progress")).toContainText("1 of");

  await page.keyboard.press("2");
  await expect(page.getByRole("heading", { name: "Ladder growth chart" })).toBeVisible();
  await page.locator(".bar-group").nth(2).hover();
  await expect(page.locator("tbody tr[data-hot='true']")).toHaveCount(1);

  await page.keyboard.press("3");
  await expect(page.locator(".bed")).toHaveCount(6);
  await page.getByRole("button", { name: /^3G/ }).click();
  await expect(page.locator(".scope")).toBeVisible();
  await page.getByLabel("Constant network bandwidth").fill("90");
  await expect(page.locator(".readout")).toContainText("Smooth");
  await page.screenshot({ path: `${shots}/03-network-ward.png`, fullPage: true });

  await page.keyboard.press("7");
  await expect(page.locator("table")).toContainText("Samsung Tizen");
});

test("DRM sample: decoded PSSH, layers, license challenge with Clear Key", async ({ page }) => {
  await openSample(page, "Multi-DRM cbcs");
  await page.keyboard.press("5");
  await expect(page.locator(".layer")).toHaveCount(4);
  await expect(page.locator(".layer").first()).toContainText("Widevine");
  await page.getByText(/Decoded PSSH boxes/).click();
  await expect(page.locator(".card").first()).toContainText("6e5a1d26");
  await page.getByRole("button", { name: /Check this browser/ }).click();
  await expect(page.locator(".layer").nth(1).locator("table")).toBeVisible({ timeout: 15_000 });
  await page.getByLabel("DRM system").selectOption("clearkey");
  await page.getByRole("button", { name: "Generate license request" }).click();
  await expect(page.locator(".layer").nth(2)).toContainText("Generated", { timeout: 15_000 });
  await page.screenshot({ path: `${shots}/04-drm.png`, fullPage: true });
});

test("report: share link round-trips to /report", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openSample(page, "Short live window");
  await page.keyboard.press("8");
  await page.getByRole("button", { name: "Create share link" }).click();
  const link = await page.locator("input[readonly]").inputValue();
  expect(link).toContain("/report#r=");
  await page.goto(link);
  await expect(page.locator(".diagnosis")).toContainText("2 errors");
  await expect(page.locator(".finding")).toHaveCount(2);
  await page.screenshot({ path: `${shots}/05-report.png`, fullPage: true });
});

test("real stream via proxy: Big Buck Bunny + player lab playback", async ({ page }) => {
  await openSample(page, "Big Buck Bunny");
  await expect(page.locator(".facts")).toContainText("HLS");
  await page.keyboard.press("4");
  await page.getByRole("button", { name: "3G", exact: true }).click();
  await page.locator("#sheet").getByRole("button", { name: /Play in lab/ }).click();
  const log = page.locator(".log");
  await expect(log).toContainText(/Manifest loaded|error/i, { timeout: 45_000 });
  await page.waitForTimeout(6000);
  await page.screenshot({ path: `${shots}/06-player-lab.png`, fullPage: true });
  console.log("LAB LOG:\n" + (await log.innerText()).split("\n").slice(0, 16).join("\n"));
});

test("Clear Key DRM playback in the lab", async ({ page }) => {
  await openSample(page, "Angel One · Clear Key");
  await page.keyboard.press("4");
  await page.getByRole("group", { name: "DRM mode" }).getByRole("button", { name: "Clear Key" }).click();
  await page.getByRole("button", { name: /Use Shaka demo Clear Key/ }).click();
  await page.locator("#sheet").getByRole("button", { name: /Play in lab/ }).click();
  await expect(page.locator(".log")).toContainText(/Manifest loaded|error/i, { timeout: 45_000 });
  await page.waitForTimeout(5000);
  console.log("CLEARKEY LOG:\n" + (await page.locator(".log").innerText()).split("\n").slice(0, 12).join("\n"));
  await page.screenshot({ path: `${shots}/07-clearkey.png`, fullPage: true });
});

test("live monitor on a real live stream", async ({ page }) => {
  await openSample(page, "Unified live");
  await page.keyboard.press("6");
  await page.getByRole("button", { name: /Start watching/ }).click();
  await expect(page.locator(".events li").first()).toContainText(/Started watching/, { timeout: 30_000 });
  await page.waitForTimeout(9000);
  await page.screenshot({ path: `${shots}/08-live.png`, fullPage: true });
  console.log("LIVE:", await page.locator(".pulse-pill").innerText(), "|", await page.locator(".stats").first().innerText());
});

test("error guides render", async ({ page }) => {
  await page.goto("/errors");
  await page.getByRole("link", { name: /7000/ }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("7000");
  await page.screenshot({ path: `${shots}/09-error-7000.png`, fullPage: true });
});

test("landing starter case → result → Back button and logo both return to a fresh start", async ({ page }) => {
  await page.goto("/");
  await page.locator(".starter-case").first().click();
  await expect(page.locator(".casebar")).toBeVisible({ timeout: 30_000 });
  await page.goBack();
  await expect(page.getByRole("heading", { name: /Is your stream healthy/ })).toBeVisible();
  await expect(page.locator(".casebar")).toHaveCount(0);

  await page.locator(".starter-case").first().click();
  await expect(page.locator(".casebar")).toBeVisible({ timeout: 30_000 });
  await page.mouse.wheel(0, 1500);
  await expect(page.locator(".casebar")).toBeInViewport();
  await page.locator(".casebar").getByRole("button", { name: /New examination/ }).click();
  await expect(page.locator("#stream-url")).toBeFocused();

  await page.locator(".starter-case").first().click();
  await expect(page.locator(".casebar")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("link", { name: /StreamDoctor home/ }).click();
  await expect(page.locator(".starter-case")).toHaveCount(3);
});

test("learning layer: primers, term tooltips, beginner toggle and the Learn page", async ({ page }) => {
  await openSample(page, "Multi-DRM cbcs");
  await expect(page.locator(".primer")).toContainText("New to stream reports?");
  await page.locator(".finding .expand").first().click();
  await expect(page.locator(".why").first()).toBeVisible();

  await page.keyboard.press("5");
  const term = page.locator(".term", { hasText: "cbcs" }).first();
  await term.hover();
  const pop = page.getByRole("tooltip");
  await expect(pop).toContainText("Apple");
  await page.screenshot({ path: `${shots}/10-tooltip.png` });
  await pop.getByRole("link", { name: /Learn more/ }).click();
  await expect(page).toHaveURL(/\/learn#cbcs/);
  await expect(page.locator("#cbcs")).toBeVisible();
  await page.screenshot({ path: `${shots}/11-learn.png`, fullPage: true });

  await page.locator("#cbcs").getByRole("link", { name: /See it in a real case/ }).click();
  await expect(page.locator(".diagnosis")).toBeVisible({ timeout: 30_000 });
  await page.getByText("Beginner mode").click();
  await expect(page.locator(".primer")).toHaveCount(0);
  await page.getByText("Beginner mode").click();
  await expect(page.locator(".primer")).toHaveCount(1);
});
