import type OpenAI from "openai";

// SDK convenience fields are not guaranteed on raw streaming events.
// Only assistant message content belongs in the conversation.
export function finalChatText(response: OpenAI.Responses.Response): string {
  let text = "";
  for (const item of response.output ?? []) {
    if (item.type !== "message" || item.role !== "assistant") continue;
    for (const part of item.content) {
      if (part.type === "output_text") text += part.text;
      if (part.type === "refusal") text += part.refusal;
    }
  }
  return text || response.output_text || "";
}
