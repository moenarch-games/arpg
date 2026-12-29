import { expect, leaveWorld, test } from "./fixtures.js";

// The crypt and its monsters load after the hero: the game starts without them and never waits.
test("the crypt and its monsters arrive while the game already runs", async ({
  page,
  appUrl,
}, info) => {
  test.setTimeout(240_000);
  const arrived: string[] = [];
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (path.includes("/kits/") && response.ok()) arrived.push(path.split("/").at(-1)!);
  });
  // The tests' browser draws in software, which would not load them, and draws all of it slowly.
  await page.setViewportSize({ width: 400, height: 260 });
  await page.goto(appUrl + "?seed=42&detail=full");
  await expect(page.getByRole("status").first()).toHaveText("Ready", { timeout: 60_000 });
  await page.getByRole("button", { name: "Enter World", exact: true }).click();
  const canvas = page.locator("canvas.game-canvas");
  await expect(canvas).toBeVisible();
  await expect
    .poll(() => arrived.filter((path) => path.endsWith(".gltf")).sort(), { timeout: 180_000 })
    .toEqual([
      "crypt-halls.pieces.default.gltf",
      ...["archer", "bruiser", "brute", "defender", "skirmisher"].map(
        (who) => `crypt-undead.${who}.default.gltf`,
      ),
    ]);
  await page.waitForTimeout(1500);
  await canvas.screenshot({ path: info.outputPath("crypt.png") });
  await info.attach("crypt", { body: await canvas.screenshot(), contentType: "image/png" });
  // A second run draws from the same copies.
  const before = arrived.length;
  await leaveWorld(page, { confirm: true });
  await page.getByRole("button", { name: "Enter World", exact: true }).click();
  await expect(canvas).toBeVisible();
  expect(arrived.length).toBe(before);
});

test("the game plays on with stand-ins when a kit does not load", async ({ page, appUrl }) => {
  const warnings: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "warning") warnings.push(message.text());
  });
  await page.route("**/kits/**", (route) => route.fulfill({ status: 404, body: "missing" }));
  await page.goto(appUrl + "?seed=42&detail=full");
  await expect(page.getByRole("status").first()).toHaveText("Ready", { timeout: 60_000 });
  await page.getByRole("button", { name: "Enter World", exact: true }).click();
  await expect.poll(() => warnings.filter((text) => text.includes("stand-in")).length).toBe(6);
  const canvas = page.locator("canvas.game-canvas");
  const standing = await canvas.screenshot();
  await page.keyboard.down("s");
  await page.waitForTimeout(700);
  const moving = await canvas.screenshot();
  await page.keyboard.up("s");
  expect(moving.equals(standing)).toBe(false);
});

test("a browser without a graphics card keeps the plain crypt and downloads nothing for it", async ({
  page,
  appUrl,
}) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.includes("/kits/")) asked.push(request.url());
  });
  await page.goto(appUrl + "?seed=42");
  await expect(page.getByRole("status").first()).toHaveText("Ready", { timeout: 60_000 });
  await page.getByRole("button", { name: "Enter World", exact: true }).click();
  await expect(page.locator("canvas.game-canvas")).toBeVisible();
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
});
