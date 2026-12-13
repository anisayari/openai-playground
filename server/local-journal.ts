import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { appendPrivateLine, isRegularFile, redactString, sanitize } from "./local-data";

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

const filePattern = /^open-studio-\d{4}-\d{2}-\d{2}-\d{3,}\.jsonl$/;

function numberFromEnv(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function anonymizeSessionId(value: string) {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function parseEntry(line: string): JournalEntry | undefined {
  try {
    const entry = JSON.parse(line);
    if (entry && typeof entry === "object" &&
        ["id", "timestamp", "category", "action", "summary"].every((key) => typeof entry[key] === "string") &&
        ["info", "warn", "error"].includes(entry.level) &&
        Number.isFinite(Date.parse(entry.timestamp))) return entry;
  } catch {
    // An interrupted write must not hide earlier events.
  }
}

function dateStamp(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function ensureDirectory(directory: string) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
}

export class LocalJournal {
  readonly directory: string;
  readonly contentLogging: boolean;
  readonly maxFileBytes: number;

  constructor() {
    this.directory = path.resolve(
      process.env.OPEN_STUDIO_LOG_DIR || path.join(process.cwd(), "data", "logs"),
    );
    this.contentLogging = ["1", "true", "on"].includes(
      String(process.env.OPEN_STUDIO_LOG_CONTENT || "").toLowerCase(),
    );
    this.maxFileBytes =
      numberFromEnv(process.env.OPEN_STUDIO_LOG_MAX_MB, 5) * 1024 * 1024;
    ensureDirectory(this.directory);
  }

  private files() {
    ensureDirectory(this.directory);
    return fs
      .readdirSync(this.directory, { withFileTypes: true })
      .filter((file) => file.isFile() && filePattern.test(file.name))
      .map((file) => file.name)
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  }

  private nextFilePath(lineBytes: number) {
    const prefix = `open-studio-${dateStamp()}-`;
    const todayFiles = this.files().filter((name) => name.startsWith(prefix));
    const currentName = todayFiles.at(-1) || `${prefix}001.jsonl`;
    const currentPath = path.join(this.directory, currentName);
    const currentSize = isRegularFile(currentPath)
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
      appendPrivateLine(this.nextFilePath(Buffer.byteLength(line)), line);
      return entry;
    } catch (error) {
      console.error("[journal]", error);
      return null;
    }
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

  async *exportChunks() {
    for (const file of this.files()) {
      const filePath = this.resolveFile(file);
      if (!filePath) continue;
      let terminated = true;
      for await (const chunk of fs.createReadStream(filePath)) {
        terminated = chunk[chunk.length - 1] === 10;
        yield chunk;
      }
      // A file can be missing its final newline after an interruption.
      // Keep any damaged tail separate from the next file's first entry.
      if (!terminated) yield Buffer.from("\n");
    }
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
        const entry = parseEntry(line);
        if (entry) entries.push(entry);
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
      eventCount += content.split(/\r?\n/).filter(parseEntry).length;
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
      !isRegularFile(resolved)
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
