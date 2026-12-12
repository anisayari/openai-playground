import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { recordMicrophone, recordingFilename } from "../src/microphone";

function fixture(t: TestContext) {
  const track = { stop: t.mock.fn() };
  const stream = { getTracks: () => [track] };
  class Recorder {
    static isTypeSupported(type: string) { return type === "audio/mp4"; }
    mimeType: string;
    state = "inactive";
    ondataavailable?: (event: { data: Blob }) => void;
    onstop?: () => void;
    constructor(_stream: unknown, options: { mimeType: string }) {
      this.mimeType = options.mimeType;
    }
    start() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["sample"]) });
      this.onstop?.();
    }
  }
  function replace(name: string, value: unknown) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  replace("navigator", { mediaDevices: { getUserMedia: async () => stream } });
  replace("MediaRecorder", Recorder);
  const controller = new AbortController();
  const onReady = t.mock.fn((blob: Blob) => blob);
  const onError = t.mock.fn();
  const start = () => recordMicrophone(controller.signal, onReady, onError);
  return { track, controller, Recorder, onReady, onError, start };
}

test("a permission granted after leaving the voice screen immediately releases the mic", async (t) => {
  const { track, controller, onReady, start } = fixture(t);
  const permission = start();
  controller.abort();
  assert.equal(await permission, undefined);
  assert.equal(track.stop.mock.callCount(), 1);
  assert.equal(onReady.mock.callCount(), 0);
});

test("discarding a recording stops the mic without submitting audio", async (t) => {
  const { track, controller, start, onReady, onError } = fixture(t);
  const session = await start();
  controller.abort();
  session!.finish();
  assert.equal(track.stop.mock.callCount(), 1);
  assert.equal(onReady.mock.callCount(), 0);
  assert.equal(onError.mock.callCount(), 0);
});

test("an explicit finish submits once with the browser's actual audio format", async (t) => {
  const { track, start, onReady } = fixture(t);
  const session = await start();
  session!.finish();
  session!.finish();
  assert.equal(track.stop.mock.callCount(), 1);
  assert.equal(onReady.mock.callCount(), 1);
  const blob = onReady.mock.calls[0].arguments[0];
  assert.equal(recordingFilename(blob.type), "recording.m4a");
  assert.equal(await blob.text(), "sample");
});

test("a recorder startup error releases the original stream", async (t) => {
  const { track, Recorder, start, onReady } = fixture(t);
  t.mock.method(Recorder.prototype, "start", () => { throw new Error("unsupported"); });
  await assert.rejects(start(), /unsupported/);
  assert.equal(track.stop.mock.callCount(), 1);
  assert.equal(onReady.mock.callCount(), 0);
});
