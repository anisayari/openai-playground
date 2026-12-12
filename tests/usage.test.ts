import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "open-studio-usage-"));
after(() => fs.rmSync(root, { force: true, recursive: true }));
const previous = process.env.OPEN_STUDIO_USAGE_DIR;
process.env.OPEN_STUDIO_USAGE_DIR = root;
const { LocalUsage } = await import("../server/local-usage");
const ledger = new LocalUsage();
if (previous === undefined) delete process.env.OPEN_STUDIO_USAGE_DIR;
else process.env.OPEN_STUDIO_USAGE_DIR = previous;

const chat = { category: "chat" as const, model: "gpt-4o", operation: "response" };
const image = { model: "gpt-image-2", operation: "generation" };

test("missing usage counters cannot produce a zero or discounted estimate", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 2, 1, 10) });
  ledger.clear();
  const incomplete = [
    {},
    { output_tokens: 100 },
    { input_tokens: 100 },
    { input_tokens: -1, output_tokens: 1 },
  ];
  for (const usage of incomplete) {
    assert.equal(ledger.recordText({ ...chat, usage })?.estimatedCostUsd, null);
    assert.equal(ledger.recordImage({ ...image, usage })?.estimatedCostUsd, null);
    assert.equal(ledger.recordVoice({ model: chat.model, transcriptionUsage: usage })?.estimatedCostUsd, null);
  }
  const zero = { input_tokens: 0, output_tokens: 0 };
  assert.equal(ledger.recordText({ ...chat, usage: zero })?.estimatedCostUsd, 0);
  assert.equal(ledger.recordText({ ...chat, usage: {
    ...zero, input_tokens_details: { cached_tokens: 1 },
  } })?.estimatedCostUsd, null);
  assert.equal(ledger.recordImage({ ...image, usage: {
    ...zero, input_tokens_details: { text_tokens: 0, image_tokens: -1 },
  } })?.estimatedCostUsd, null);
  assert.equal(ledger.recordImage({ ...image, usage: {
    input_tokens: 100, output_tokens: 50, input_tokens_details: { text_tokens: 30, image_tokens: 70 },
  } })?.estimatedCostUsd, 0.00221);
  const summary = ledger.summary(1);
  assert.equal(summary.invalidLines, 0);
  assert.equal(summary.totals.unpricedRequests, 3 * incomplete.length + 2);
  assert.equal(summary.totals.estimatedCostUsd, 0.00221);
});

test("inconsistent pricing and future entries on the same day cannot inflate current totals", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 2, 1, 10) });
  ledger.clear();
  const event = ledger.recordText({ ...chat, usage: { input_tokens: 10, output_tokens: 2 } })!;
  const changes = [
    { costStatus: "unavailable", estimatedCostUsd: 50 },
    { timestamp: new Date(Date.now() + 1_800_000).toISOString(), estimatedCostUsd: 45 },
  ];
  for (const change of changes) {
    fs.appendFileSync(ledger.filePath, JSON.stringify({ ...event, ...change }) + "\n");
  }
  const result = ledger.summary(1);
  assert.equal(result.invalidLines, 1);
  assert.equal(result.totals.requests, 1);
  assert.equal(result.totals.estimatedCostUsd, event.estimatedCostUsd);
  assert.equal(result.daily[0].categories[0].estimatedCostUsd, event.estimatedCostUsd);
  t.mock.timers.tick(1_800_000);
  assert.equal(ledger.summary(1).totals.requests, 2);
});
