import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright";

test("a local edit always uses the visible source and the selected region", async (t) => {
  const origin = "http://localhost:5173";
  const assets = new Set(readdirSync("dist/assets").map((file) => "/assets/" + file));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: "block", reducedMotion: "reduce" });
  page.setDefaultTimeout(7500);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.name));
  await page.route("**/*", (route) => {
    const { origin: site, pathname } = new URL(route.request().url());
    if (origin === site) {
      if (pathname === "/") return route.fulfill({ path: "dist/index.html" });
      if (assets.has(pathname)) return route.fulfill({ path: "dist" + pathname });
      if (pathname === "/api/settings/status") {
        return route.fulfill({ json: { configured: true, source: "session", revision: "fixture" } });
      }
    }
    errors.push("unexpected request");
    return route.abort();
  });
  await page.goto(origin);
  await page.locator(".model-badge").filter({ hasText: "Ready" }).waitFor({ state: "attached" });
  const button = (name: string) => page.getByRole("button", { name, exact: true }).first();
  await button("Images").click();
  await button("Edit").click();

  // Two synthetic source files finish in reverse order. A third, local
  // canvas supplies the fake edit result. No source pixels leave this page.
  const fixtures = await page.evaluate(`
    (() => {
      const fixture = width => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = 48;
        canvas.getContext('2d').fillRect(0, 0, width, 48);
        return canvas.toDataURL('image/png').split(',')[1];
      };
      const read = FileReader.prototype.readAsDataURL;
      window.reads = [];
      FileReader.prototype.readAsDataURL = function(file) {
        window.reads.push(() => new Promise(resolve => {
          this.addEventListener('loadend', () => resolve(), { once: true });
          read.call(this, file);
        }));
      };
      window.edits = [];
      const encode = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function(fn, ...args) {
        if (window.failMask) return fn(null);
        return encode.call(this, fn, ...args);
      };
      const actual = window.fetch;
      window.fetch = async (input, init) => {
        if (input !== '/api/images/edit') return actual(input, init);
        const file = init.body.get('image'), mask = init.body.get('mask');
        const record = { name: file.name, masked: !!mask };
        if (mask) {
          const image = await createImageBitmap(mask);
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(image, 0, 0);
          record.mask = [image.width, image.height,
            ctx.getImageData(image.width / 2, 24, 1, 1).data[3], ctx.getImageData(0, 0, 1, 1).data[3]];
          image.close();
        }
        window.edits.push(record);
        return Response.json({ image: fixture(64), mimeType: 'image/png' });
      };
      return [fixture(128), fixture(96)];
    })()
  `) as string[];
  const upload = page.locator('input[type="file"]:not([multiple])');
  for (const [index, base64] of fixtures.entries()) {
    await upload.setInputFiles({ name: "source" + index + ".png", mimeType: "image/png", buffer: Buffer.from(base64, "base64") });
  }
  await page.evaluate("window.reads.pop()()");
  const canvas = page.locator(".image-editor canvas");
  await page.waitForFunction(() => document.querySelector<HTMLCanvasElement>(".image-editor canvas")?.width === 96);
  await page.evaluate("window.reads.pop()()");
  await page.locator(".image-controls textarea").fill("Synthetic edit");
  await page.getByTitle("Rectangle selection").click();
  const select = async () => {
    const box = await canvas.boundingBox();
    assert.ok(box);
    await page.mouse.move(box.x + box.width / 4, box.y + box.height / 4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 3 / 4, box.y + box.height * 3 / 4, { steps: 4 });
    await page.mouse.up();
    assert.ok(await page.getByTitle("Undo selection").isEnabled());
  };
  await select();
  await page.getByTitle("Undo selection").click();
  await page.getByTitle("Redo selection").click();
  await button("Generate").click();
  await button("Edit").click();
  await canvas.waitFor();
  const kept = await page.getByTitle("Undo selection").isEnabled();
  assert.ok(kept);

  // A failed mask encoding must never turn a selection into a full edit.
  await page.evaluate("window.failMask = true");
  await button("Apply edit").click();
  await page.locator(".image-controls .inline-error, .iteration-preview").first().waitFor();
  const failedSubmissions = await page.evaluate("window.edits.length");
  await page.evaluate("window.failMask = false");
  await button("Apply edit").click();
  await page.waitForFunction((n) => document.querySelectorAll(".iteration-preview").length > n, failedSubmissions as number);
  const edit = await page.evaluate("window.edits.at(-1)");
  assert.deepEqual({ kept, failedSubmissions, edit }, {
    kept: true, failedSubmissions: 0,
    edit: { name: "source1.png", masked: true, mask: [96, 48, 0, 255] },
  });
  await button("Iterate from result").click();
  await page.waitForFunction(() => document.querySelector<HTMLCanvasElement>(".image-editor canvas")?.width === 64);
  assert.ok(await page.getByTitle("Undo selection").isDisabled());
  await upload.setInputFiles({ name: "bad.png", mimeType: "image/png", buffer: Buffer.from("invalid image") });
  await page.evaluate("window.reads.pop()()");
  await page.getByText(/Could not decode/).waitFor();
  assert.equal(await canvas.getAttribute("width"), "64");

  // An empty rectangle is not permission to edit every pixel.
  await canvas.click();
  await button("Apply edit").click();
  await page.getByText(/selection is empty/).waitFor();
  assert.equal(await page.evaluate("window.edits.length"), 1);
  await page.getByTitle("Clear selection").click();
  await button("Apply edit").click();
  await page.locator(".iteration-preview").nth(1).waitFor();
  assert.deepEqual(await page.evaluate("window.edits.at(-1)"), { name: "source-image.png", masked: false });
  await page.locator(".iteration-branch").first().click();
  await page.getByText("Iteration loaded as the new editable source.").waitFor();
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])), /image\/png|Synthetic edit/);
  assert.deepEqual(errors, []);
});
