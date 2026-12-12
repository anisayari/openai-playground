import fs from "node:fs";

export function redactString(value: string) {
  return value
    .replace(/\bsk-[A-Za-z0-9_-]+/gi, "[REDACTED_API_KEY]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/([?&](?:api[_-]?key|access[_-]?token|token|secret|signature)=)[^&\s]+/gi, "$1[REDACTED]");
}

// A log entry may contain usage counters such as input_tokens or cached_tokens.
// Keep these counters while suppressing credential fields at any depth.
export function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    const redacted = redactString(value);
    return redacted.length > 250_000
      ? `${redacted.slice(0, 250_000)}\n[TRUNCATED]`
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
    const result: Record<string, unknown> = Object.create(null);
    for (const [key, item] of Object.entries(value)) {
      const counter = /^(input|output|cached|total|audio|text|reasoning|image)_tokens(_details)?$/i.test(key);
      const sensitive = /api.?key|authorization|cookie|secret|token|password|session.?id/i.test(key);
      result[redactString(key)] = sensitive && !counter ? "[REDACTED]" : sanitize(item, depth + 1);
    }
    return result;
  }
  return redactString(String(value));
}

export function isRegularFile(file: string) {
  return fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() === true;
}

export function appendPrivateLine(file: string, line: string) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error("Expected a regular data file.");
  const flags = fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_RDWR |
    (fs.constants.O_NOFOLLOW ?? 0);
  const fd = fs.openSync(file, flags, 0o600);
  try {
    // If the previous process stopped mid-write, isolate the damaged tail
    // instead of concatenating it with the first new record.
    const size = fs.fstatSync(fd).size;
    const tail = Buffer.alloc(1);
    if (size && fs.readSync(fd, tail, 0, 1, size - 1) && tail[0] !== 10) {
      line = "\n" + line;
    }
    fs.writeFileSync(fd, line, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}
