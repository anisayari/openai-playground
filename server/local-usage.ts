import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { appendPrivateLine, isRegularFile, sanitize } from "./local-data";

export type UsageCategory = "chat" | "voice" | "image";
export type UsageCostStatus = "estimated" | "partial" | "unavailable";

export type UsageEntry = {
  id: string;
  timestamp: string;
  category: UsageCategory;
  operation: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  inputTextTokens: number;
  inputImageTokens: number;
  inputAudioTokens: number;
  estimatedCostUsd: number | null;
  costStatus: UsageCostStatus;
  details?: Record<string, unknown>;
};

type UsageEntryInput = Omit<UsageEntry, "id" | "timestamp">;

type TokenUsage = {
  input_tokens?: number;
  output_tokens?: number;
  input_tokens_details?: {
    cached_tokens?: number;
    text_tokens?: number;
    image_tokens?: number;
  };
  input_token_details?: {
    text_tokens?: number;
    audio_tokens?: number;
  };
};

type TextPrice = {
  id: string;
  input: number;
  cached: number;
  output: number;
  longContext?: {
    threshold: number;
    input: number;
    cached: number;
    output: number;
  };
};

const pricingSnapshot = "2026-06-12";
const categoryColors: Record<UsageCategory, string> = {
  chat: "#b9f227",
  voice: "#7c9cff",
  image: "#ff9f6e",
};
const textPrices: TextPrice[] = [
  {
    id: "gpt-5.5",
    input: 5,
    cached: 0.5,
    output: 30,
    longContext: {
      threshold: 272_000,
      input: 10,
      cached: 1,
      output: 45,
    },
  },
  {
    id: "gpt-5.4",
    input: 2.5,
    cached: 0.25,
    output: 15,
    longContext: {
      threshold: 272_000,
      input: 5,
      cached: 0.5,
      output: 22.5,
    },
  },
  { id: "gpt-5.4-mini", input: 0.75, cached: 0.075, output: 4.5 },
  { id: "gpt-5.4-nano", input: 0.2, cached: 0.02, output: 1.25 },
  { id: "gpt-5.2", input: 1.75, cached: 0.175, output: 14 },
  { id: "gpt-5.1", input: 1.25, cached: 0.125, output: 10 },
  { id: "gpt-5-mini", input: 0.25, cached: 0.025, output: 2 },
  { id: "gpt-5-nano", input: 0.05, cached: 0.005, output: 0.4 },
  { id: "gpt-5", input: 1.25, cached: 0.125, output: 10 },
  { id: "gpt-4.1-mini", input: 0.4, cached: 0.1, output: 1.6 },
  { id: "gpt-4.1-nano", input: 0.1, cached: 0.025, output: 0.4 },
  { id: "gpt-4.1", input: 2, cached: 0.5, output: 8 },
  { id: "gpt-4o-mini", input: 0.15, cached: 0.075, output: 0.6 },
  { id: "gpt-4o", input: 2.5, cached: 1.25, output: 10 },
  { id: "o4-mini", input: 1.1, cached: 0.275, output: 4.4 },
  { id: "o3", input: 2, cached: 0.5, output: 8 },
];

function isTokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function safeNumber(value: unknown) {
  return isTokenCount(value) ? value : 0;
}

// Keep known counts for the ledger, but never price an absent count as zero.
function hasTotals(usage: TokenUsage | undefined): usage is TokenUsage & {
  input_tokens: number;
  output_tokens: number;
} {
  return isTokenCount(usage?.input_tokens) && isTokenCount(usage?.output_tokens);
}

function roundMoney(value: number) {
  return Math.round(value * 100_000_000) / 100_000_000;
}

function localDateStamp(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function matchingTextPrice(model: string) {
  const normalized = model.toLowerCase();
  const exact = textPrices.find((price) => normalized === price.id);
  if (exact) return exact;
  const datedModel = normalized.replace(/-\d{4}-\d{2}-\d{2}$/, "");
  return textPrices.find((price) => datedModel === price.id);
}

function estimateTextCost(model: string, usage: TokenUsage | undefined) {
  if (!hasTotals(usage)) return null;
  const price = matchingTextPrice(model);
  if (!price) return null;

  const { input_tokens: inputTokens, output_tokens: outputTokens } = usage;
  const cachedTokens = usage.input_tokens_details?.cached_tokens ?? 0;
  if (!isTokenCount(cachedTokens) || cachedTokens > inputTokens) return null;
  const rate =
    price.longContext && inputTokens > price.longContext.threshold
      ? price.longContext
      : price;
  return roundMoney(
    ((inputTokens - cachedTokens) * rate.input +
      cachedTokens * rate.cached +
      outputTokens * rate.output) /
      1_000_000,
  );
}

function imageUsageParts(usage: TokenUsage | undefined) {
  return {
    inputTokens: safeNumber(usage?.input_tokens),
    outputTokens: safeNumber(usage?.output_tokens),
    inputTextTokens: safeNumber(
      usage?.input_tokens_details?.text_tokens,
    ),
    inputImageTokens: safeNumber(
      usage?.input_tokens_details?.image_tokens,
    ),
  };
}

function estimateImageCost(model: string, usage: TokenUsage | undefined) {
  if (!hasTotals(usage) || !/^gpt-image-2(?:-\d{4}-\d{2}-\d{2})?$/i.test(model)) return null;
  const { text_tokens = 0, image_tokens = 0 } = usage.input_tokens_details ?? {};
  if (!isTokenCount(text_tokens) || !isTokenCount(image_tokens)) return null;
  if (text_tokens + image_tokens !== usage.input_tokens) return null;
  return roundMoney(
    (text_tokens * 5 + image_tokens * 8 + usage.output_tokens * 30) / 1_000_000,
  );
}

function transcriptionUsageParts(usage: TokenUsage | undefined) {
  return {
    inputTokens: safeNumber(usage?.input_tokens),
    outputTokens: safeNumber(usage?.output_tokens),
    inputAudioTokens: safeNumber(
      usage?.input_token_details?.audio_tokens,
    ),
    inputTextTokens: safeNumber(
      usage?.input_token_details?.text_tokens,
    ),
  };
}

function estimateTranscriptionCost(usage: TokenUsage | undefined) {
  if (!hasTotals(usage)) return null;
  return roundMoney(
    (usage.input_tokens * 2.5 + usage.output_tokens * 10) / 1_000_000,
  );
}

function ensureDirectory(directory: string) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
}

function validEntry(value: unknown): value is UsageEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as UsageEntry;
  return typeof entry.timestamp === "string" && Number.isFinite(Date.parse(entry.timestamp)) &&
    ["chat", "voice", "image"].includes(entry.category) &&
    ["estimated", "partial", "unavailable"].includes(entry.costStatus) &&
    typeof entry.model === "string" && typeof entry.operation === "string" &&
    isTokenCount(entry.inputTokens) && isTokenCount(entry.outputTokens) &&
    (entry.costStatus === "unavailable"
      ? entry.estimatedCostUsd === null
      : entry.estimatedCostUsd !== null && Number.isFinite(entry.estimatedCostUsd) && entry.estimatedCostUsd >= 0);
}

export class LocalUsage {
  private failedWrites = 0;
  readonly directory: string;
  readonly filePath: string;

  constructor() {
    this.directory = path.resolve(
      process.env.OPEN_STUDIO_USAGE_DIR ||
        path.join(process.cwd(), "data", "usage"),
    );
    this.filePath = path.join(this.directory, "open-studio-usage.jsonl");
    ensureDirectory(this.directory);
  }

  private entries() {
    ensureDirectory(this.directory);
    const entries: UsageEntry[] = [];
    let invalidLines = 0;
    if (isRegularFile(this.filePath)) {
      for (const line of fs.readFileSync(this.filePath, "utf8").split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const entry = JSON.parse(line);
          if (validEntry(entry)) {
            entries.push(entry);
            continue;
          }
        } catch {
          // A truncated final line must not invalidate earlier records.
        }
        invalidLines++;
      }
    }
    return { entries, invalidLines };
  }

  record(input: UsageEntryInput) {
    const entry: UsageEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      ...input,
      model: sanitize(input.model) as string,
      operation: sanitize(input.operation) as string,
      details: sanitize(input.details) as UsageEntry["details"],
    };
    try {
      ensureDirectory(this.directory);
      appendPrivateLine(this.filePath, `${JSON.stringify(entry)}\n`);
      return entry;
    } catch {
      // The upstream request already succeeded. Retrying it can bill twice.
      this.failedWrites++;
      console.warn("[usage] Could not append to the local ledger.");
      return null;
    }
  }

  recordText({
    category,
    operation,
    model,
    usage,
    details,
  }: {
    category: "chat" | "voice";
    operation: string;
    model: string;
    usage?: TokenUsage;
    details?: Record<string, unknown>;
  }) {
    const estimatedCostUsd = estimateTextCost(model, usage);
    return this.record({
      category,
      operation,
      model,
      inputTokens: safeNumber(usage?.input_tokens),
      outputTokens: safeNumber(usage?.output_tokens),
      cachedInputTokens: safeNumber(
        usage?.input_tokens_details?.cached_tokens,
      ),
      inputTextTokens: safeNumber(usage?.input_tokens),
      inputImageTokens: 0,
      inputAudioTokens: 0,
      estimatedCostUsd,
      costStatus: estimatedCostUsd === null ? "unavailable" : "estimated",
      details,
    });
  }

  recordVoice({
    model,
    responseUsage,
    transcriptionUsage,
    details,
  }: {
    model: string;
    responseUsage?: TokenUsage;
    transcriptionUsage?: TokenUsage;
    details?: Record<string, unknown>;
  }) {
    const responseCost = estimateTextCost(model, responseUsage);
    const transcriptionCost = estimateTranscriptionCost(transcriptionUsage);
    const transcription = transcriptionUsageParts(transcriptionUsage);
    const responseInput = safeNumber(responseUsage?.input_tokens);
    const responseOutput = safeNumber(responseUsage?.output_tokens);
    const estimatedCostUsd =
      responseCost === null && transcriptionCost === null
        ? null
        : roundMoney((responseCost || 0) + (transcriptionCost || 0));

    return this.record({
      category: "voice",
      operation: "conversation",
      model: `${model} + gpt-4o-transcribe + gpt-4o-mini-tts`,
      inputTokens: responseInput + transcription.inputTokens,
      outputTokens: responseOutput + transcription.outputTokens,
      cachedInputTokens: safeNumber(
        responseUsage?.input_tokens_details?.cached_tokens,
      ),
      inputTextTokens: responseInput + transcription.inputTextTokens,
      inputImageTokens: 0,
      inputAudioTokens: transcription.inputAudioTokens,
      estimatedCostUsd,
      costStatus: estimatedCostUsd === null ? "unavailable" : "partial",
      details: {
        ...details,
        note: "Speech synthesis cost is not included because this response does not expose token usage.",
      },
    });
  }

  recordImage({
    operation,
    model,
    usage,
    details,
  }: {
    operation: string;
    model: string;
    usage?: TokenUsage;
    details?: Record<string, unknown>;
  }) {
    const parts = imageUsageParts(usage);
    const estimatedCostUsd = estimateImageCost(model, usage);
    return this.record({
      category: "image",
      operation,
      model,
      inputTokens: parts.inputTokens,
      outputTokens: parts.outputTokens,
      cachedInputTokens: 0,
      inputTextTokens: parts.inputTextTokens,
      inputImageTokens: parts.inputImageTokens,
      inputAudioTokens: 0,
      estimatedCostUsd,
      costStatus: estimatedCostUsd === null ? "unavailable" : "estimated",
      details,
    });
  }

  summary(days = 30) {
    const parsedDays = Number(days);
    const safeDays = Number.isFinite(parsedDays)
      ? Math.min(365, Math.max(1, Math.round(parsedDays)))
      : 30;
    const now = new Date();
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const start = new Date(today);
    start.setDate(start.getDate() - safeDays + 1);
    const ledger = this.entries();
    const entries = ledger.entries
      .filter((entry) => {
        const time = new Date(entry.timestamp);
        return time >= start && time <= now;
      })
      .sort((left, right) => left.timestamp.localeCompare(right.timestamp));

    const categories = (["chat", "voice", "image"] as const).map(
      (category) => {
        const matching = entries.filter((entry) => entry.category === category);
        return {
          category,
          color: categoryColors[category],
          requests: matching.length,
          inputTokens: matching.reduce(
            (total, entry) => total + entry.inputTokens,
            0,
          ),
          outputTokens: matching.reduce(
            (total, entry) => total + entry.outputTokens,
            0,
          ),
          estimatedCostUsd: roundMoney(
            matching.reduce(
              (total, entry) => total + (entry.estimatedCostUsd || 0),
              0,
            ),
          ),
        };
      },
    );

    const byDate = new Map<string, UsageEntry[]>();
    for (const entry of entries) {
      const stamp = localDateStamp(new Date(entry.timestamp));
      const group = byDate.get(stamp) || [];
      group.push(entry);
      byDate.set(stamp, group);
    }

    const daily = Array.from({ length: safeDays }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      const stamp = localDateStamp(date);
      const dailyEntries = byDate.get(stamp) || [];
      return {
        date: stamp,
        categories: (["chat", "voice", "image"] as const).map((category) => {
          const matching = dailyEntries.filter(
            (entry) => entry.category === category,
          );
          return {
            category,
            color: categoryColors[category],
            requests: matching.length,
            tokens: matching.reduce(
              (total, entry) =>
                total + entry.inputTokens + entry.outputTokens,
              0,
            ),
            estimatedCostUsd: roundMoney(
              matching.reduce(
                (total, entry) =>
                  total + (entry.estimatedCostUsd || 0),
                0,
              ),
            ),
          };
        }),
      };
    });

    return {
      directory: this.directory,
      filePath: this.filePath,
      days: safeDays,
      invalidLines: ledger.invalidLines,
      failedWrites: this.failedWrites,
      pricingSnapshot,
      totals: {
        requests: entries.length,
        inputTokens: entries.reduce(
          (total, entry) => total + entry.inputTokens,
          0,
        ),
        outputTokens: entries.reduce(
          (total, entry) => total + entry.outputTokens,
          0,
        ),
        estimatedCostUsd: roundMoney(
          entries.reduce(
            (total, entry) => total + (entry.estimatedCostUsd || 0),
            0,
          ),
        ),
        partialCostRequests: entries.filter(
          (entry) => entry.costStatus === "partial",
        ).length,
        unpricedRequests: entries.filter(
          (entry) => entry.costStatus === "unavailable",
        ).length,
      },
      categories,
      daily,
      recent: entries.slice(-20).reverse(),
    };
  }

  exportPath() {
    return isRegularFile(this.filePath) ? this.filePath : null;
  }

  clear() {
    if (!isRegularFile(this.filePath)) return false;
    fs.rmSync(this.filePath, { force: true });
    return true;
  }
}

export const localUsage = new LocalUsage();
