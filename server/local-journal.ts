import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type JournalLevel = "info" | "warn" | "error";

export type JournalEntry = {
  id: string;
  timestamp: string;
  level: JournalLevel;
  category: string;
  action: string;
  summary: string;
  sessionId?: string;
  data?: Record<string, unknown>;
};

type JournalInput = Omit<JournalEntry, "id" | "timestamp">;

const filePattern = /^open-studio-\d{4}-\d{2}-\d{2}-\d{3}\.jsonl$/;
const defaultMaxBytes = 5 * 1024 * 1024;
const maxStringLength = 250_000;

function numberFromEnv(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function redactString(value: string) {
  return value
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_API_KEY]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi, "Bearer [REDACTED]");
}

function anonymizeSessionId(value: string) {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    const redacted = redactString(value);
    return redacted.length > maxStringLength
      ? `${redacted.slice(0, maxStringLength)}\n[TRUNCATED]`
      : redacted;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (Buffer.isBuffer(value)) {
    return { type: "Buffer", bytes: value.byteLength };
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitize(item, depth + 1));
  }
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (/api.?key|authorization|cookie|secret|token/i.test(key)) {
        result[key] = "[REDACTED]";
      } else {
        result[key] = sanitize(item, depth + 1);
      }
    }
    return result;
  }
  return String(value);
}

function dateStamp(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function ensureDirectory(directory: string) {
  fs.mkdirSync(directory, { recursive: true });
}

export class LocalJournal {
  readonly directory: string;
  readonly contentLogging: boolean;
  readonly maxFileBytes: number;

  constructor() {
    this.directory = path.resolve(
      process.env.OPEN_STUDIO_LOG_DIR || path.join(process.cwd(), "data", "logs"),
    );
    this.contentLogging = !["0", "false", "off"].includes(
      String(process.env.OPEN_STUDIO_LOG_CONTENT || "true").toLowerCase(),
    );
    this.maxFileBytes =
      numberFromEnv(process.env.OPEN_STUDIO_LOG_MAX_MB, 5) * 1024 * 1024;
    ensureDirectory(this.directory);
  }

  private files() {
    ensureDirectory(this.directory);
    return fs
      .readdirSync(this.directory)
      .filter((name) => filePattern.test(name))
      .sort();
  }

  private nextFilePath(lineBytes: number) {
    const prefix = `open-studio-${dateStamp()}-`;
    const todayFiles = this.files().filter((name) => name.startsWith(prefix));
    const currentName = todayFiles.at(-1) || `${prefix}001.jsonl`;
    const currentPath = path.join(this.directory, currentName);
    const currentSize = fs.existsSync(currentPath)
      ? fs.statSync(currentPath).size
      : 0;

    if (currentSize === 0 || currentSize + lineBytes <= this.maxFileBytes) {
      return currentPath;
    }

    const currentIndex = Number(currentName.slice(prefix.length, -6)) || 1;
    return path.join(
      this.directory,
      `${prefix}${String(currentIndex + 1).padStart(3, "0")}.jsonl`,
    );
  }

  write(input: JournalInput) {
    try {
      const entry: JournalEntry = {
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        level: input.level,
        category: redactString(input.category),
        action: redactString(input.action),
        summary: redactString(input.summary),
        sessionId: input.sessionId
          ? anonymizeSessionId(input.sessionId)
          : undefined,
        data: input.data
          ? (sanitize(input.data) as Record<string, unknown>)
          : undefined,
      };
      const line = `${JSON.stringify(entry)}\n`;
      fs.appendFileSync(
        this.nextFilePath(Buffer.byteLength(line)),
        line,
        "utf8",
      );
      return entry;
    } catch (error) {
      console.error("[journal]", error);
      return null;
    }
  }

  error(
    error: unknown,
    input: Omit<JournalInput, "level" | "data"> & {
      data?: Record<string, unknown>;
    },
  ) {
    const normalized =
      error instanceof Error
        ? { name: error.name, message: error.message, stack: error.stack }
        : { message: String(error) };
    return this.write({
      ...input,
      level: "error",
      data: { ...input.data, error: normalized },
    });
  }

  listFiles() {
    return this.files()
      .reverse()
      .map((name) => {
        const filePath = path.join(this.directory, name);
        const stats = fs.statSync(filePath);
        return {
          name,
          size: stats.size,
          modifiedAt: stats.mtime.toISOString(),
        };
      });
  }

  recent(limit = 50) {
    const parsedLimit = Number(limit);
    const safeLimit = Number.isFinite(parsedLimit)
      ? Math.min(500, Math.max(1, Math.round(parsedLimit)))
      : 50;
    const entries: JournalEntry[] = [];

    for (const name of this.files().reverse()) {
      const lines = fs
        .readFileSync(path.join(this.directory, name), "utf8")
        .split(/\r?\n/)
        .filter(Boolean)
        .reverse();
      for (const line of lines) {
        try {
          entries.push(JSON.parse(line) as JournalEntry);
        } catch {
          // Keep reading older valid entries if one line is incomplete.
        }
        if (entries.length >= safeLimit) return entries;
      }
    }
    return entries;
  }

  status() {
    const files = this.listFiles();
    let eventCount = 0;
    for (const file of files) {
      const content = fs.readFileSync(path.join(this.directory, file.name), "utf8");
      eventCount += content.split(/\r?\n/).filter(Boolean).length;
    }
    return {
      directory: this.directory,
      contentLogging: this.contentLogging,
      maxFileBytes: this.maxFileBytes,
      totalBytes: files.reduce((total, file) => total + file.size, 0),
      eventCount,
      lastEventAt: this.recent(1)[0]?.timestamp || null,
      files,
    };
  }

  resolveFile(name: string) {
    if (!filePattern.test(name)) return null;
    const resolved = path.resolve(this.directory, name);
    if (
      path.dirname(resolved).toLowerCase() !== this.directory.toLowerCase() ||
      !fs.existsSync(resolved)
    ) {
      return null;
    }
    return resolved;
  }

  clear() {
    const files = this.files();
    for (const name of files) {
      fs.rmSync(path.join(this.directory, name), { force: true });
    }
    return files.length;
  }
}

export const journal = new LocalJournal();
