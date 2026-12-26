import { test, expect } from "./fixtures.js";

test("two local players split, pause, rejoin and restart a shared dungeon", async ({
  page,
  appUrl,
}, info) => {
  // Software rendering can slow the host's fixed-tick timer considerably in
  // split screen. Advance game time explicitly so the heroes always travel
  // the same distance, regardless of how long a click or screenshot takes.
  const epoch = Date.UTC(2026, 0, 1);
  await page.clock.install({ time: epoch });
  await page.clock.pauseAt(epoch + 1000);
  await page.setViewportSize({ width: 864, height: 540 });
  await page.goto(appUrl + "?seed=42");
  await expect(page.getByRole("button", { name: "Enter World", exact: true })).toBeEnabled({
    timeout: 30000,
  });
  await page.getByRole("button", { name: "Couch co-op" }).click();
  const start = page.getByRole("button", { name: "Start together" });
  await expect(start).toBeVisible({ timeout: 30000 });
  const views = page.locator("canvas.game-canvas:visible");
  await expect(views).toHaveCount(1);
  await start.click();
  await page.keyboard.press("o");
  await page.clock.runFor(64);
  await expect(
    page.getByRole("region", { name: "Player 2" }).getByText("Bow", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Player 1" }).getByText("Sword", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("together.png") });
  await page.keyboard.down("a");
  await page.keyboard.down("ArrowRight");
  await page.clock.runFor(1000);
  await expect(views).toHaveCount(2);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.keyboard.up("a");
  await page.keyboard.up("ArrowRight");
  await page.clock.runFor(100);
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await page.screenshot({ path: info.outputPath("apart.png") });
  await page.keyboard.down("d");
  await page.keyboard.down("ArrowLeft");
  await page.clock.runFor(700);
  await expect(views).toHaveCount(1);
  await page.keyboard.up("d");
  await page.keyboard.up("ArrowLeft");
  await page.clock.resume();
  await page.getByRole("link", { name: "Solo" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Restart dungeon" }).click();
  await dialog.getByRole("button", { name: "Restart dungeon" }).click();
  await expect(start).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Player 2" }).getByText("Sword", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Solo" }).click();
  await expect(page.getByRole("button", { name: "Enter World", exact: true })).toBeEnabled({
    timeout: 30000,
  });
});

// Replace only room discovery and signaling. Chromium negotiates the real peer
// connection and sends the controller layout and inputs on its data channel.
test("phones own separate heroes and a lost phone can fall back to keys", async ({
  page,
  browser,
  appUrl,
}) => {
  const endpoint = "127.0.0.1:8787/rooms";
  const hosts = new Map<string, import("@playwright/test").WebSocketRoute>();
  const signals = async (target: import("@playwright/test").Page) => {
    await target.route("http://" + endpoint + "**", async (route) => {
      const [, , code] = new URL(route.request().url()).pathname.split("/");
      const displayCode = code || "ABCD-EFGH-000" + (hosts.size + 1);
      await route.fulfill({
        headers: { "Access-Control-Allow-Origin": new URL(appUrl).origin },
        json: {
          roomId: displayCode,
          displayCode,
          hostToken: "host",
          guestToken: "guest",
          websocketPath: "/rooms/" + displayCode,
        },
      });
    });
    await target.routeWebSocket("ws://" + endpoint + "/**", (socket) => {
      const url = new URL(socket.url());
      if (url.searchParams.get("role") === "host") {
        hosts.set(url.pathname, socket);
        return;
      }
      const host = hosts.get(url.pathname)!;
      host.onMessage((data) => socket.send(data));
      socket.onMessage((data) => host.send(data));
      host.send(JSON.stringify({ type: "peer-connected", peerRole: "guest" }));
    });
  };
  await signals(page);
  await page.goto(appUrl + "?couch=1&seed=42");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(button("Start together")).toBeVisible({ timeout: 30000 });
  async function connect(id: number) {
    await button("Player " + id + " · Pair phone").click();
    await expect(page.locator("dialog canvas")).toBeVisible();
    const href = await page.getByRole("link", { name: "Open controller" }).getAttribute("href");
    const phone = await browser.newPage({
      hasTouch: true,
      viewport: id === 1 ? { width: 780, height: 390 } : { width: 390, height: 780 },
    });
    await signals(phone);
    await phone.goto(href!);
    await expect(phone.getByRole("status")).toHaveText("Player " + id);
    await expect(button("Player " + id + " · Disconnect")).toBeVisible();
    await expect(phone.getByRole("button")).toHaveCount(16);
    const assets = await phone.evaluate(() =>
      performance.getEntriesByType("resource").map((entry) => entry.name),
    );
    expect(assets.filter((url) => /\.wasm|\/characters\/|main\.tsx/.test(url))).toEqual([]);
    return phone;
  }
  const first = await connect(1);
  const second = await connect(2);
  const weapon = (id: number) => page.getByRole("region", { name: "Player " + id });
  await page.bringToFront();
  await button("Start together").click();
  await page.keyboard.press("x");
  await second.getByRole("button", { name: "Weapon" }).tap();
  await expect(weapon(2)).toContainText("Bow");
  await expect(weapon(1)).toContainText("Sword");
  await second.getByRole("button", { name: "Attack", exact: true }).tap();
  await expect(weapon(2)).toContainText("Draw");
  await second.close();
  await expect(button("Resume")).toBeVisible();
  await expect(button("Player 2 · Pair phone")).toBeVisible();
  await button("Resume").click();
  await expect(weapon(2)).not.toContainText("Draw");
  await page.keyboard.press("o");
  await expect(weapon(2)).toContainText("Sword");
  await first.getByRole("button", { name: "Weapon" }).tap();
  await expect(weapon(1)).toContainText("Bow");
  await first.close();
});
