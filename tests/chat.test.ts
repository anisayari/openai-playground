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
