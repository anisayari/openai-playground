import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright";

const origin = "http://localhost:5173";
const assets = new Set(readdirSync("dist/assets").map((file) => "/assets/" + file));

for (const width of [390, 1280]) {
  test("chat survives tool changes and clears on request at " + width + "px", async (t) => {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width, height: 820 },
      serviceWorkers: "block",
      reducedMotion: width === 390 ? "reduce" : "no-preference",
    });
    page.setDefaultTimeout(7000);
    const errors: string[] = [];
    let configured = true;
    const calls: { message: string; previousResponseId?: string }[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // Nothing is sent to a running API, even when the developer has a local key.
    await page.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin) {
        const path = url.pathname;
        if (path === "/") return route.fulfill({ path: "dist/index.html" });
        if (assets.has(path)) return route.fulfill({ path: "dist" + path });
        if (path === "/api/settings/key" && request.method() === "DELETE") {
          configured = false;
          return route.fulfill({ json: { configured, source: "none" } });
        }
        if (path === "/api/settings/status") {
          return route.fulfill({ json: { configured, source: configured ? "session" : "none" } });
        }
        if (path === "/api/journal/status") {
          return route.fulfill({ json: { eventCount: 0, files: [], totalBytes: 0, lastEventAt: null } });
        }
        if (path === "/api/journal/recent") return route.fulfill({ json: { entries: [] } });
        if (path === "/api/usage") {
          const totals = { requests: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0,
            unpricedRequests: 0, partialCostRequests: 0 };
          return route.fulfill({ json: { totals, categories: [], daily: [], days: 30, invalidLines: 0 } });
        }
        if (path === "/api/chat") {
          calls.push(request.postDataJSON());
          const events: object[] = [{ type: "delta", text: "Réponse " + calls.length }];
          if (calls.length !== 2) events.push({ type: "done", responseId: "reply-" + calls.length });
          return route.fulfill({
            contentType: "application/x-ndjson",
            body: events.map((e) => JSON.stringify(e)).join("\n"),
          });
        }
      }
      errors.push("Unexpected request to " + url.origin + url.pathname);
      return route.abort();
    });
    await page.goto(origin);
    await page.locator(".model-badge").filter({ hasText: "Ready" }).waitFor({ state: "attached" });
    const button = (name: string) => page.getByRole("button", { name, exact: true }).first();
    const input = page.getByRole("textbox", { name: "Message" });
    const send = async (value: string) => {
      const next = calls.length + 1;
      await input.fill(value);
      await input.press("Enter");
      await page.getByText("Réponse " + next, { exact: true }).waitFor();
      await button("Send").waitFor();
    };
    await send("First");
    await send("Second");
    const interrupted = page.getByText("Open Studio · Incomplete");
    await interrupted.waitFor();
    await input.fill("Unsent draft");
    await button("Voice").click();
    await button("Speak").waitFor();
    await button("Chat").click();
    await interrupted.waitFor();
    assert.equal(await button("Chat").getAttribute("aria-current"), "page");
    assert.equal(await input.inputValue(), "Unsent draft");
    await send("Third");
    assert.equal(calls[2].previousResponseId, "reply-1");
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("Unsent draft")), false);
    await input.fill("To clear");
    await button("New conversation").click();
    assert.equal(await input.inputValue(), "");
    assert.equal(await page.locator(".message").count(), 0);
    await send("Fresh");
    assert.equal(calls[3].previousResponseId, undefined);
    await button("Settings").click();
    const panel = page.getByRole("dialog", { name: "Settings" });
    await panel.waitFor();
    await page.keyboard.press("Shift+Tab");
    assert.ok(await panel.evaluate((node) => node.contains(document.activeElement)));
    await panel.getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByText("Session API key removed.").waitFor();
    assert.ok(await panel.evaluate((node) => node.contains(document.activeElement)));
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    assert.ok(await button("Settings").evaluate((node) => node === document.activeElement));
    assert.equal(await page.locator(".message").count(), 0);
    assert.deepEqual(errors, []);
  });
}
