// A network read may split a record anywhere, even inside a UTF-8 character.
export async function readChatStream(
  body: ReadableStream<Uint8Array>,
  append: (delta: string) => void,
  signal?: AbortSignal,
  replace?: (text: string) => void,
): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parts: string[] = [];
  const unreadable = () => new Error("The server sent an unreadable chat response.");

  function record(bytes: Uint8Array, more: boolean): string | undefined {
    let line: string;
    try {
      parts.push(decoder.decode(bytes, { stream: more }));
      if (more) return;
      line = parts.join("");
      parts.length = 0;
    } catch {
      throw unreadable();
    }
    if (!line.trim()) return;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      throw unreadable();
    }
    if (event?.type === "delta" || event?.type === "replace") {
      if (typeof event.text !== "string") throw unreadable();
      if (event.type === "delta") append(event.text);
      else if (replace) replace(event.text);
      else throw new Error("The final response differed from the streamed text.");
    } else if (event?.type === "done") {
      if (typeof event.responseId !== "string" || !event.responseId.trim()) throw unreadable();
      return event.responseId;
    } else if (event?.type === "error") {
      throw new Error(event.error || "Chat failed.");
    }
  }

  // A custom transport may ignore the fetch signal or never settle its
  // cancellation promise. Cancel the read directly without blocking cleanup.
  function cancel() {
    void reader.cancel().catch(() => undefined);
  }
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    signal?.throwIfAborted();
    while (true) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) {
        const id = record(new Uint8Array(), false);
        if (id) return id;
        throw new Error("The chat stream closed before the response was complete.");
      }
      let start = 0;
      while (start < value.length) {
        const end = value.indexOf(10, start);
        const id = record(value.subarray(start, end < 0 ? undefined : end), end < 0);
        signal?.throwIfAborted();
        if (id) return id;
        if (end < 0) break;
        start = end + 1;
      }
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}
