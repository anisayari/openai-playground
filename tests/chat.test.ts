import assert from "node:assert/strict";
import { test } from "node:test";
import { readChatStream } from "../src/chat-stream";

function bytes(text: string) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
}

test("chat decodes split UTF-8, Windows line endings and an unterminated final record", async () => {
  let answer = "";
  const stream = bytes('{"type":"delta","text":"café 🌿"}\r\n\n{"type":"done","responseId":"id"}');
  const id = await readChatStream(stream, (delta) => { answer += delta; });
  assert.equal(id, "id");
  assert.equal(answer, "café 🌿");
  assert.equal(stream.locked, false);
});

test("incomplete streams preserve text without claiming a completed response", async () => {
  let answer = "";
  const stream = bytes('{"type":"delta","text":"start"}\n');
  await assert.rejects(readChatStream(stream, (delta) => { answer += delta; }), /closed/);
  assert.equal(answer, "start");
  assert.equal(stream.locked, false);
});

test("malformed and failed streams release their readers and report errors", async () => {
  for (const [body, message] of [
    ["{", /unreadable/],
    ['{"type":"error","error":"model unavailable"}\n', /model unavailable/],
  ] as const) {
    const stream = bytes(body);
    await assert.rejects(readChatStream(stream, () => undefined), message);
    assert.equal(stream.locked, false);
  }
});

test("stopping releases a pending reader and ignores queued text, even when cancellation hangs", async () => {
  for (const queued of [false, true]) {
    const stop = new AbortController();
    let cancellations = 0;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        if (queued) {
          controller.enqueue(new TextEncoder().encode(
            '{"type":"delta","text":"first"}\n{"type":"delta","text":"late"}\n{"type":"done","responseId":"late"}\n',
          ));
        }
      },
      cancel() {
        cancellations++;
        return new Promise<void>(() => {});
      },
    });
    let text = "";
    const pending = readChatStream(stream, (delta) => { text += delta; stop.abort(); }, stop.signal);
    if (!queued) stop.abort();
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(text, queued ? "first" : "");
    assert.equal(cancellations, 1);
    assert.equal(stream.locked, false);
  }
});

test("completion does not wait for transport cleanup and accepts a corrected final snapshot", async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(
        '{"type":"delta","text":"partial"}\n{"type":"replace","text":"新 🌿"}\n{"type":"done","responseId":"ok"}\n',
      ));
    },
    cancel: () => new Promise<void>(() => {}),
  });
  let text = "";
  const id = await readChatStream(stream, (delta) => { text += delta; }, undefined, (next) => { text = next; });
  assert.equal(id, "ok");
  assert.equal(text, "新 🌿");
  assert.equal(stream.locked, false);
});

test("invalid UTF-8 keeps preceding records and cannot be acknowledged as complete", async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([
        ...new TextEncoder().encode('{"type":"delta","text":"intact"}\n{"type":"delta","text":"'),
        0xff,
        ...new TextEncoder().encode('"}\n{"type":"done","responseId":"wrong"}\n'),
      ]));
    },
  });
  let text = "";
  await assert.rejects(readChatStream(stream, (delta) => { text += delta; }), /unreadable/);
  assert.equal(text, "intact");
  assert.equal(stream.locked, false);
});
