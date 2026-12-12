// The server sends newline-delimited JSON. A network read may split a record
// anywhere, including in the middle of a multi-byte character.
export async function readChatStream(
  body: ReadableStream<Uint8Array>,
  append: (delta: string) => void,
): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = done ? "" : lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          throw new Error("The server sent an unreadable chat response.");
        }
        if (event?.type === "delta" && typeof event.text === "string") {
          append(event.text);
        } else if (event?.type === "done" && typeof event.responseId === "string" && event.responseId) {
          return event.responseId;
        } else if (event?.type === "error") {
          throw new Error(event.error || "Chat failed.");
        }
      }
      if (done) throw new Error("The chat stream closed before the response was complete.");
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
