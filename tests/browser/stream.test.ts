import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import type { Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type Browser } from "playwright";

test("the built chat cancels the real local response stream on stop, tool change and page exit", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "open-studio-stream-"));
  const old = process.env;
  process.env = {
    ...old,
    DOTENV_CONFIG_PATH: path.join(root, "no-env"),
    OPEN_STUDIO_LOG_DIR: path.join(root, "logs"),
    OPEN_STUDIO_USAGE_DIR: path.join(root, "usage"),
    OPEN_STUDIO_LOG_CONTENT: "false",
    OPENAI_API_KEY: "local-fixture",
    OPENAI_LOG: "off",
    OPENAI_BASE_URL: "https://provider.invalid/v1",
  };
  let browser: Browser | undefined;
  let server: Server | undefined;
  t.after(async () => {
    await browser?.close();
    server?.closeAllConnections();
    server?.close();
    process.env = old;
    fs.rmSync(root, { force: true, recursive: true });
  });

  // Exercise the SDK's real streaming decoder, without a provider connection.
  const calls: { input: string; previous_response_id?: string }[] = [];
  const stopped = new Set<number>();
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(String(url), "https://provider.invalid/v1/responses");
    calls.push(JSON.parse(String(init.body)));
    const index = calls.length;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: object) => controller.enqueue(
          new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`),
        );
        if (index === 1) {
          send({ type: "response.output_text.delta", delta: "Draft" });
          send({
            type: "response.completed",
            response: {
              id: "acknowledged", usage: { input_tokens: 10, output_tokens: 2 },
              output: [{ type: "message", role: "assistant", content: [
                { type: "output_text", text: "Final 🖋️\n\n![Linked](https://media.invalid/image)" },
              ] }],
            },
          });
          controller.close();
        } else {
          send({ type: "response.output_text.delta", delta: "Fragment " + index });
          init.signal!.addEventListener("abort", () => {
            stopped.add(index);
            controller.error(new DOMException("Stopped", "AbortError"));
          }, { once: true });
        }
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  });

  const { app } = await import("../../server/index");
  const { journal } = await import("../../server/local-journal");
  const { localUsage } = await import("../../server/local-usage");
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const errors: string[] = [];
  const page = await browser.newPage({ serviceWorkers: "block", reducedMotion: "reduce" });
  page.on("pageerror", (error) => errors.push(error.name));
  page.setDefaultTimeout(7500);
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    errors.push("external request");
    return route.abort();
  });
  await page.goto(origin);
  await page.locator(".model-badge").filter({ hasText: "Ready" }).waitFor({ state: "attached" });
  const input = page.getByRole("textbox", { name: "Message" });
  const button = (name: string) => page.getByRole("button", { name, exact: true }).first();
  const submit = async (n: number) => {
    await input.fill("Question " + n);
    await input.press("Enter");
    await page.getByText(n === 1 ? "Final 🖋️" : "Fragment " + n, { exact: true }).waitFor();
  };
  await submit(1);
  await page.getByRole("link", { name: "Linked" }).waitFor();
  assert.equal(await page.getByText("Draft", { exact: true }).count(), 0);
  await submit(2);
  await button("Stop response").click();
  await page.getByText("Open Studio · Incomplete").waitFor();
  await submit(3);
  await input.fill("Unsent draft");
  await button("Voice").click();
  await button("Speak").waitFor();
  await button("Chat").click();
  await button("Send").waitFor();
  assert.equal(await input.inputValue(), "Unsent draft");
  await submit(4);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await button("Send").waitFor();
  assert.equal(await page.getByText("Open Studio · Incomplete").count(), 3);
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])), /Question|Final|Fragment/);
  await submit(5);
  await page.close();
  for (let i = 0; i < 100 && stopped.size < 4; i++) await delay(25);
  assert.deepEqual(stopped, new Set([2, 3, 4, 5]));
  assert.equal(calls.length, 5);
  assert.ok(calls.slice(1).every((call) => call.previous_response_id === "acknowledged"));
  assert.equal(localUsage.summary().totals.requests, 1);
  const history = journal.recent(50);
  assert.equal(history.filter((entry) => entry.action === "disconnected").length, 4);
  assert.doesNotMatch(JSON.stringify(history), /Question|Final|Fragment|Unsent draft|local-fixture/);
  assert.deepEqual(errors, []);
});
