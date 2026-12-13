import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { SessionKeys, isLocalRequest, sessionLifetime } from "../server/local-access";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "open-studio-"));
after(() => fs.rmSync(root, { force: true, recursive: true }));
process.env.DOTENV_CONFIG_PATH = path.join(root, "no-env");
process.env.OPEN_STUDIO_LOG_DIR = path.join(root, "logs");
process.env.OPEN_STUDIO_USAGE_DIR = path.join(root, "usage");
delete process.env.OPEN_STUDIO_LOG_CONTENT;
delete process.env.OPENAI_API_KEY;
const { journal, LocalJournal } = await import("../server/local-journal");
const { localUsage } = await import("../server/local-usage");
const { app } = await import("../server/index");
const sampleKey = ["sk", "test", "example"].join("-");
const host = "localhost:5173";

// Send the real Express middleware an HTTP message without binding a port.
async function request(method: string, url: string, body = "", headers = {}) {
  const socket = new Socket();
  let wire = "";
  socket.write = ((chunk: Buffer, ...args: unknown[]) => {
    wire += chunk.toString();
    const callback = args.at(-1);
    if (typeof callback === "function") callback();
    return true;
  }) as typeof socket.write;
  const req = new IncomingMessage(socket);
  req.method = method;
  req.url = url;
  req.headers = {
    host,
    origin: `http://${host}`,
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(body)),
    ...headers,
  };
  if (body) req.push(Buffer.from(body));
  req.push(null);
  req.complete = true;
  const res = new ServerResponse(req);
  res.assignSocket(socket);
  const finished = once(res, "finish");
  app(req, res);
  await finished;
  socket.destroy();
  const data = wire.split("\r\n\r\n")[1];
  return {
    status: res.statusCode,
    headers: res.getHeaders(),
    body: String(res.getHeader("content-type")).includes("ndjson")
      ? data.trim().split("\n").map((line) => JSON.parse(line))
      : JSON.parse(data),
  };
}

test("only same-origin loopback browsers or local CLI clients are accepted", () => {
  assert.ok(isLocalRequest(host, `http://${host}`, "same-origin"));
  assert.ok(isLocalRequest("127.0.0.1:8787"));
  assert.ok(isLocalRequest("[::1]:8787"));
  for (const bad of [undefined, "localhost.evil", "127.0.0.1:90000", "localhost@evil"]) {
    assert.equal(isLocalRequest(bad), false);
  }
  assert.equal(isLocalRequest(host, "null"), false);
  assert.equal(isLocalRequest(host, "http://localhost:9000"), false);
  assert.equal(isLocalRequest(host, undefined, "cross-site"), false);
});

test("middleware checks the origin before parsing JSON or clearing data", async () => {
  const res = await request("POST", "/api/settings/key", "{", { origin: "https://example.test" });
  assert.equal(res.status, 403);
  assert.equal(res.headers["cache-control"], "no-store");
  assert.equal((await request("DELETE", "/api/journal", "", { host: "example.test" })).status, 403);
});

test("activation rotates identifiers and expires even if the timer is delayed", (t) => {
  const keys = new SessionKeys();
  const id = keys.activate("old");
  const fresh = keys.activate("fresh", id);
  assert.notEqual(fresh, id);
  assert.equal(keys.get(id), undefined);
  assert.equal(keys.get(fresh), "fresh");
  const expired = Date.now() + sessionLifetime;
  t.mock.method(Date, "now", () => expired);
  assert.equal(keys.get(fresh), undefined);
  keys.remove(fresh);
});

test("settings use only a freshly issued cookie, clear it and restore the environment fallback", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ object: "list", data: [{ id: "fixture" }] }),
  );
  const prior = "open_studio_session=fixed";
  const result = await request("POST", "/api/settings/key", JSON.stringify({ apiKey: sampleKey }), { cookie: prior });
  assert.equal(result.status, 200);
  assert.equal(upstream.mock.callCount(), 1);
  const cookie = String(result.headers["set-cookie"]);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /Max-Age=43200/);
  assert.ok(!JSON.stringify(result).includes(sampleKey));
  assert.ok(!cookie.includes(prior));
  const headers = { cookie: cookie.split(";")[0] };
  const status = (cookie: string) => request("GET", "/api/settings/status", "", { cookie });
  assert.equal((await status(prior)).body.source, "none");
  assert.equal((await status(headers.cookie)).body.source, "session");
  process.env.OPENAI_API_KEY = "fixture";
  t.after(() => { delete process.env.OPENAI_API_KEY; });
  const result2 = await request("DELETE", "/api/settings/key", "", headers);
  assert.equal(result2.body.source, "environment");
  assert.match(String(result2.headers["set-cookie"]), /Expires=/);
  assert.equal((await status(headers.cookie)).body.source, "environment");
});

test("malformed requests and rejected keys cannot expose keys, request bodies or query values", async (t) => {
  const malformed = await request("POST", "/api/settings/key?note=private-note", "{private-body");
  assert.equal(malformed.status, 400);
  t.mock.method(globalThis, "fetch", async () => Response.json({
    error: { message: "Invalid key " + sampleKey, type: "authentication_error" },
  }, { status: 401 }));
  const denied = await request("POST", "/api/settings/key", JSON.stringify({ apiKey: sampleKey }));
  assert.equal(denied.status, 401);
  const data = JSON.stringify([malformed, denied, journal.recent(100)]);
  assert.ok(!data.includes(sampleKey));
  assert.doesNotMatch(data, /private-note|private-body/);
});

const event = {
  level: "info" as const, category: "test", action: "done", summary: "completed",
};

test("journal defaults to metadata, keeps token counts and redacts common credentials", () => {
  assert.equal(journal.contentLogging, false);
  const entry = journal.write({
    ...event,
    sessionId: "private-session",
    summary: "Bearer private-bearer " + sampleKey,
    data: {
      input_tokens: 40,
      metadata: [{ password: "private-secret", accessToken: "private-token" }],
      url: "https://example.test/?api_key=private-key",
    },
  });
  assert.equal(entry?.data?.input_tokens, 40);
  assert.doesNotMatch(JSON.stringify(entry), /private-/);
  assert.ok(!JSON.stringify(entry).includes(sampleKey));
});

test("journal skips malformed JSON and orders rotations after file 999", () => {
  const first = journal.listFiles()[0];
  const file = journal.resolveFile(first.name)!;
  fs.appendFileSync(file, 'null\n{"timestamp":5}\n{\n');
  assert.equal(journal.status().eventCount, journal.recent(500).length);
  assert.equal(journal.resolveFile("../" + first.name), null);
  const name = file.replace(/001\.jsonl$/, "999.jsonl");
  fs.copyFileSync(file, name);
  process.env.OPEN_STUDIO_LOG_MAX_MB = "0.000001";
  const tiny = new LocalJournal();
  tiny.write(event);
  tiny.write(event);
  assert.match(tiny.listFiles()[0].name, /1001\.jsonl$/);
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o077, 0);
});

const usage = { input_tokens: 100, output_tokens: 15, input_tokens_details: { cached_tokens: 20 } };
const record = (model: string) => localUsage.recordText({
  category: "chat", operation: "response", model, usage,
});

test("dated models price cached input, unsupported variants and missing image breakdowns stay unpriced", () => {
  assert.equal(record("gpt-4o-2024-08-06")?.estimatedCostUsd, 0.000375);
  assert.equal(record("gpt-4o-unknown")?.estimatedCostUsd, null);
  const image = localUsage.recordImage({ operation: "edit", model: "gpt-image-2", usage });
  assert.equal(image?.estimatedCostUsd, null);
  assert.equal(localUsage.summary().totals.unpricedRequests, 2);
});

test("invalid or future ledger entries do not corrupt daily or overall totals", () => {
  localUsage.clear();
  const entry = record("gpt-4o")!;
  const future = { ...entry, timestamp: "2500-01-01T00:00:00.000Z" };
  const invalid = { ...entry, inputTokens: "10" };
  fs.appendFileSync(localUsage.filePath, [null, future, invalid].map((e) => JSON.stringify(e)).join("\n") + "\n{\n");
  const result = localUsage.summary(9999);
  assert.equal(result.invalidLines, 3);
  assert.equal(result.totals.requests, 1);
  assert.equal(result.daily.length, 365);
  assert.equal(result.totals.inputTokens, 100);
  assert.equal(result.daily.at(-1)?.categories[0].tokens, 115);
});

test("ledger write failure cannot discard the already billed response", () => {
  localUsage.clear();
  fs.mkdirSync(localUsage.filePath);
  assert.equal(record("gpt-4o"), null);
  assert.equal(localUsage.summary().failedWrites, 1);
  assert.equal(localUsage.exportPath(), null);
  fs.rmdirSync(localUsage.filePath);
});

test("local data files cannot be redirected through symlinks", { skip: process.platform === "win32" }, () => {
  const target = path.join(root, "unrelated");
  fs.writeFileSync(target, "untouched");
  const name = "open-studio-2100-01-01-001.jsonl";
  fs.symlinkSync(target, path.join(journal.directory, name));
  fs.symlinkSync(target, localUsage.filePath);
  assert.equal(journal.resolveFile(name), null);
  assert.ok(!journal.listFiles().some((file) => file.name === name));
  assert.equal(localUsage.exportPath(), null);
  assert.equal(record("gpt-4o"), null);
  assert.equal(fs.readFileSync(target, "utf8"), "untouched");
  fs.unlinkSync(localUsage.filePath);
  fs.unlinkSync(path.join(journal.directory, name));
});

test("the first record after an interrupted journal write remains readable", () => {
  const prior = journal.listFiles()[0];
  fs.appendFileSync(journal.resolveFile(prior.name)!, '{"partial":');
  const next = journal.write({ ...event, summary: "first after restart" });
  assert.equal(journal.recent(1)[0].id, next?.id);
});

test("the chat route streams through the SDK, preserves refusals and accounts for interrupted requests", async (t) => {
  process.env.OPENAI_API_KEY = "fixture";
  t.after(() => { delete process.env.OPENAI_API_KEY; });
  localUsage.clear();
  const events = [
    [
      { type: "response.refusal.delta", delta: "private-reply" },
      { type: "response.completed", response: { id: "fixture-1", usage } },
    ],
    [
      { type: "response.output_text.delta", delta: "private-partial" },
      { type: "response.incomplete", response: { id: "fixture-2", usage } },
    ],
    [{ type: "response.completed", response: { id: "fixture-3" } }],
  ];
  const fetchMock = t.mock.method(globalThis, "fetch", async () => {
    const data = events.shift()!.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
    return new Response(data, { headers: { "content-type": "text/event-stream" } });
  });
  const chat = () => request("POST", "/api/chat", JSON.stringify({ message: "private-question" }));
  const complete = await chat();
  assert.equal(complete.body[0].text, "private-reply");
  assert.equal(complete.body[1].responseId, "fixture-1");
  const incomplete = await chat();
  assert.equal(incomplete.body[0].text, "private-partial");
  assert.equal(incomplete.body[1].type, "error");
  assert.equal(localUsage.summary().totals.inputTokens, 200);
  assert.equal((await chat()).body[0].type, "error");
  assert.equal(fetchMock.mock.callCount(), 3);
  assert.doesNotMatch(JSON.stringify([journal.recent(), localUsage.summary()]), /private-(question|reply|partial)/);
});

test("stale tabs cannot submit or replace a key after rotation or environment fallback", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", async (url: string) =>
    String(url).endsWith("/responses")
      ? new Response('data: {"type":"error","message":"synthetic"}\n\n', {
          headers: { "content-type": "text/event-stream" },
        })
      : Response.json({ object: "list", data: [{ id: "fixture" }] }),
  );
  const activate = (headers = {}) =>
    request("POST", "/api/settings/key", JSON.stringify({ apiKey: sampleKey }), headers);
  const cookieOf = (result: Awaited<ReturnType<typeof activate>>) =>
    String(result.headers["set-cookie"]).split(";")[0];
  const first = await activate();
  const firstCookie = cookieOf(first);
  const previous = (await request("GET", "/api/settings/status", "", { cookie: firstCookie })).body;
  const revision = previous.revision ?? "previous-session";
  const second = await activate({ cookie: firstCookie, "x-open-studio-revision": revision });
  assert.equal(second.status, 200);
  const cookie = cookieOf(second);
  const stale = { cookie, "x-open-studio-revision": revision };
  for (const route of ["/api/chat", "/api/voice", "/api/images/generate", "/api/images/edit"]) {
    const result = await request("POST", route, JSON.stringify({ message: "private draft" }), stale);
    assert.equal(calls.mock.callCount(), 2, "stale credentials must be rejected before provider calls");
    assert.equal(result.status, 409, route);
    assert.equal(result.headers["x-open-studio-session-changed"], "1");
  }
  assert.equal((await request("DELETE", "/api/settings/key", "", stale)).status, 409);
  assert.equal((await activate(stale)).status, 409);
  assert.equal(calls.mock.callCount(), 2);

  const active = (await request("GET", "/api/settings/status", "", { cookie })).body;
  assert.equal(active.source, "session");
  assert.ok(active.revision && active.revision !== previous.revision);
  assert.equal(active.revision, second.body.revision);
  assert.equal(first.body.revision, previous.revision);
  assert.ok(!cookie.includes(active.revision));
  assert.ok(!JSON.stringify(active).includes(sampleKey));
  process.env.OPENAI_API_KEY = "fixture";
  t.after(() => { delete process.env.OPENAI_API_KEY; });
  const current = { cookie, "x-open-studio-revision": active.revision };
  const removed = await request("DELETE", "/api/settings/key", "", current);
  assert.equal(removed.status, 200);
  assert.equal(removed.body.source, "environment");
  assert.notEqual(removed.body.revision, active.revision);
  assert.equal((await request("POST", "/api/chat", "{}", current)).status, 409);
  assert.equal((await request("POST", "/api/chat", "{}", {
    "x-open-studio-revision": removed.body.revision,
  })).status, 400);
  assert.equal(calls.mock.callCount(), 2);
});

test("an in-flight key check cannot restore a session removed in another tab", async (t) => {
  let release!: () => void;
  let entered!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  const checking = new Promise<void>((resolve) => { entered = resolve; });
  let count = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++count === 2) {
      entered();
      await waiting;
    }
    return Response.json({ object: "list", data: [{ id: "fixture" }] });
  });
  const body = JSON.stringify({ apiKey: sampleKey });
  const first = await request("POST", "/api/settings/key", body);
  const headers = {
    cookie: String(first.headers["set-cookie"]).split(";")[0],
    "x-open-studio-revision": first.body.revision,
  };
  const pending = request("POST", "/api/settings/key", body, headers);
  await checking;
  const removed = await request("DELETE", "/api/settings/key", "", headers);
  release();
  assert.equal(removed.status, 200);
  const late = await pending;
  assert.equal(late.status, 409);
  assert.equal(late.headers["set-cookie"], undefined);
  assert.equal((await request("GET", "/api/settings/status", "", headers)).body.source, "none");
});

test("expiry during an open page cannot charge the environment key", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ object: "list", data: [{ id: "fixture" }] }),
  );
  process.env.OPENAI_API_KEY = "fixture";
  t.after(() => { delete process.env.OPENAI_API_KEY; });
  const first = await request("POST", "/api/settings/key", JSON.stringify({ apiKey: sampleKey }));
  const headers = {
    cookie: String(first.headers["set-cookie"]).split(";")[0],
    "x-open-studio-revision": first.body.revision,
  };
  const expired = Date.now() + sessionLifetime;
  t.mock.method(Date, "now", () => expired);
  const result = await request("POST", "/api/images/generate", JSON.stringify({ prompt: "mock" }), headers);
  assert.equal(result.status, 409);
  assert.equal(calls.mock.callCount(), 1);
  const fallback = await request("GET", "/api/settings/status", "", headers);
  assert.equal(fallback.body.source, "environment");
  assert.notEqual(fallback.body.revision, first.body.revision);
});

test("a rotated export separates files without final newlines and preserves damaged tails", async (t) => {
  const previous = process.env.OPEN_STUDIO_LOG_DIR!;
  process.env.OPEN_STUDIO_LOG_DIR = path.join(root, "export-test");
  t.after(() => { process.env.OPEN_STUDIO_LOG_DIR = previous; });
  const fixture = new LocalJournal();
  const lines = ["A", "B", "C"].map((id) => JSON.stringify({
    ...event, timestamp: new Date().toISOString(), id, summary: "é".repeat(34_000) + id,
  }));
  const files = [lines[0], "", lines[1] + "\n" + '{"partial":', lines[2] + "\n"];
  files.forEach((text, i) => fs.writeFileSync(
    path.join(fixture.directory, `open-studio-2026-01-01-00${i + 1}.jsonl`), text,
  ));
  const chunks = [];
  for await (const chunk of fixture.exportChunks()) chunks.push(chunk);
  const output = Buffer.concat(chunks).toString();
  assert.equal(output, lines[0] + "\n" + lines[1] + '\n{"partial":\n' + lines[2] + "\n");
  assert.equal(fixture.status().eventCount, 3);
});

test("chat recovers visible final text, missing suffixes and incomplete output without logging them", async (t) => {
  process.env.OPENAI_API_KEY = "fixture";
  t.after(() => { delete process.env.OPENAI_API_KEY; });
  localUsage.clear();
  const delta = { type: "response.output_text.delta", delta: "private-" };
  const last = (text: string, type = "response.completed") => ({
    type,
    response: {
      id: "fixture", usage,
      output: [
        { type: "reasoning", summary: [{ text: "private-reasoning" }] },
        { type: "message", role: "assistant", content: [
          { type: "output_text", text }, { type: "refusal", refusal: " 🖋️" },
        ] },
      ],
    },
  });
  const batches = [
    [last("private-whole")],
    [delta, last("private-whole")],
    [delta, last("corrected")],
    [last("private-incomplete", "response.incomplete")],
    [delta],
  ];
  t.mock.method(globalThis, "fetch", async () => {
    const frames = batches.shift()!.map((e) => `data: ${JSON.stringify(e)}\n\n`);
    return new Response(frames.join(""), { headers: { "content-type": "text/event-stream" } });
  });
  const chat = async () => (await request("POST", "/api/chat", JSON.stringify({
    message: "private-question", instructions: "private-rules",
  }))).body;
  const done = { type: "done", responseId: "fixture", usage };
  assert.deepEqual(await chat(), [{ type: "delta", text: "private-whole 🖋️" }, done]);
  assert.deepEqual(await chat(), [{ type: "delta", text: "private-" }, { type: "delta", text: "whole 🖋️" }, done]);
  assert.deepEqual(await chat(), [{ type: "delta", text: "private-" }, { type: "replace", text: "corrected 🖋️" }, done]);
  const incomplete = await chat();
  assert.equal(incomplete[0].text, "private-incomplete 🖋️");
  assert.equal(incomplete[1].type, "error");
  const truncated = await chat();
  assert.equal(truncated[0].text, "private-");
  assert.equal(truncated[1].type, "error");
  assert.equal(localUsage.summary().totals.requests, 4);
  assert.equal(journal.recent(10).filter((entry) => entry.action === "stream_error").length, 2);
  assert.doesNotMatch(JSON.stringify([journal.recent(10), localUsage.summary()]), /private-/);
});
