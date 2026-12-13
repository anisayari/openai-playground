import "dotenv/config";
import fs from "node:fs";
import { once } from "node:events";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import multer from "multer";
import OpenAI, { toFile } from "openai";
import { isLocalRequest, SessionKeys, sessionLifetime } from "./local-access";
import { redactString } from "./local-data";
import { finalChatText } from "./chat-output";
import { journal } from "./local-journal";
import { localUsage } from "./local-usage";

export const app = express();
const port = Number(process.env.PORT || 8787);
const sessionCookie = "open_studio_session";
const sessionKeys = new SessionKeys();
// This public revision grants no access. It changes when the local server
// restarts and is independent of the secret key and the HttpOnly cookie.
const environmentRevision = randomUUID();
class SessionChanged extends Error {}
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, fields: 24, fieldSize: 256 * 1024, parts: 42 },
});

app.disable("x-powered-by");
app.use("/api", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (!isLocalRequest(req.get("host"), req.get("origin"), req.get("sec-fetch-site"))) {
    return res.status(403).json({ error: "Use Open Studio from its local origin." });
  }
  next();
});

app.use(express.json({ limit: "4mb" }));
app.use(cookieParser());
app.use("/api", (req, res, next) => {
  if (req.path.startsWith("/journal")) return next();
  const startedAt = Date.now();
  res.on("finish", () => {
    journal.write({
      level: res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info",
      category: "api",
      action: "request",
      summary: `${req.method} ${req.originalUrl.split("?")[0]} · ${res.statusCode}`,
      sessionId: getSessionId(req),
      data: {
        method: req.method,
        path: req.originalUrl.split("?")[0],
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
      },
    });
  });
  next();
});

function contentData(data: Record<string, unknown>) {
  return journal.contentLogging ? data : {};
}

function getSessionId(req: Request) {
  const id = req.cookies?.[sessionCookie];
  return typeof id === "string" ? id : undefined;
}

function credentials(id?: string) {
  const session = sessionKeys.lookup(id);
  const apiKey = session?.key || process.env.OPENAI_API_KEY;
  const status = {
    configured: Boolean(apiKey),
    source: session ? "session" : apiKey ? "environment" : "none",
    revision: session?.revision ?? (apiKey ? environmentRevision : "none"),
  };
  return { apiKey, status };
}

function checkedCredentials(req: Request) {
  const current = credentials(getSessionId(req));
  const revision = req.get("x-open-studio-revision");
  if (revision !== undefined && revision !== current.status.revision) throw new SessionChanged();
  return current;
}

// Check before accepting multipart input, and again when resolving the client
// in case a session expired during the upload. Older CLI clients omit the header.
app.use(["/api/settings/key", "/api/chat", "/api/voice", "/api/images"], (req, _res, next) => {
  checkedCredentials(req);
  next();
});

function getClient(req: Request) {
  const { apiKey } = checkedCredentials(req);
  if (!apiKey) {
    const error = new Error(
      "Add a valid OpenAI API key in Settings.",
    );
    Object.assign(error, { status: 401 });
    throw error;
  }
  return new OpenAI({ apiKey });
}

function cleanApiError(error: unknown) {
  if (error instanceof multer.MulterError) {
    return {
      status: error.code === "LIMIT_FILE_SIZE" ? 413 : 400,
      message: error.code === "LIMIT_FILE_SIZE" ? "Each file must be at most 25 MB." : "Invalid upload.",
      code: error.code,
    };
  }
  if (error instanceof OpenAI.APIError) {
    return {
      status: error.status || 500,
      message: error.status === 401 ? "The API key was rejected." : redactString(error.message),
      code: error.code,
      requestId: error.requestID,
    };
  }

  if (error instanceof Error) {
    const status = "status" in error ? Number(error.status) : 500;
    if ("type" in error && error.type === "entity.parse.failed") {
      return { status: 400, message: "Invalid JSON request body." };
    }
    if (!Number.isInteger(status) || status < 400 || status >= 500) {
      return { status: 500, message: "The local server could not complete this request." };
    }
    return { status, message: redactString(error.message) };
  }

  return { status: 500, message: "An unknown error occurred." };
}

function imageRequestError(message: string) {
  const error = new Error(message);
  Object.assign(error, { status: 400 });
  return error;
}

function normalizeImageSize(value: unknown) {
  const size = String(value || "auto").trim().toLowerCase();
  if (size === "auto") return size;
  const match = /^(\d+)x(\d+)$/.exec(size);
  if (!match) {
    throw imageRequestError(
      "Dimensions must use the widthxheight format.",
    );
  }

  const width = Number(match[1]);
  const height = Number(match[2]);
  const pixels = width * height;
  const ratio = Math.max(width, height) / Math.min(width, height);

  if (width % 16 !== 0 || height % 16 !== 0) {
    throw imageRequestError(
      "Width and height must be multiples of 16.",
    );
  }
  if (Math.max(width, height) > 3840) {
    throw imageRequestError("Each side must be no larger than 3840 px.");
  }
  if (ratio > 3) {
    throw imageRequestError("The maximum allowed aspect ratio is 3:1.");
  }
  if (pixels < 655_360 || pixels > 8_294_400) {
    throw imageRequestError(
      "The image must contain between 655,360 and 8,294,400 pixels.",
    );
  }

  return size;
}

function normalizeImageQuality(value: unknown) {
  const quality = String(value || "auto");
  return ["low", "medium", "high", "auto"].includes(quality)
    ? (quality as "low" | "medium" | "high" | "auto")
    : "auto";
}

function normalizeImageFormat(value: unknown) {
  const outputFormat = String(value || "png");
  return ["png", "jpeg", "webp"].includes(outputFormat)
    ? (outputFormat as "png" | "jpeg" | "webp")
    : "png";
}

function normalizeImageBackground(value: unknown) {
  return String(value) === "opaque" ? ("opaque" as const) : ("auto" as const);
}

function normalizeCompression(value: unknown) {
  const compression = Number(value);
  return Number.isFinite(compression)
    ? Math.min(100, Math.max(0, Math.round(compression)))
    : 100;
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "open-studio-api" });
});

app.get("/api/journal/status", (_req, res) => {
  res.json(journal.status());
});

app.get("/api/journal/recent", (req, res) => {
  res.json({
    entries: journal.recent(Number(req.query.limit || 50)),
  });
});

app.get("/api/journal/files/:name", (req, res) => {
  const filePath = journal.resolveFile(req.params.name);
  if (!filePath) {
    return res.status(404).json({ error: "Log file not found." });
  }
  res.download(filePath);
});

app.get("/api/journal/export", async (_req, res, next) => {
  try {
    const filename = `open-studio-history-${new Date().toISOString().slice(0, 10)}.jsonl`;
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    await pipeline(journal.exportChunks(), res);
  } catch (error) {
    if (!res.destroyed) next(error);
  }
});

app.delete("/api/journal", (_req, res) => {
  const deletedFiles = journal.clear();
  const entry = journal.write({
    level: "info",
    category: "journal",
    action: "cleared",
    summary: `Local history cleared · ${deletedFiles} file(s) removed`,
  });
  res.json({ ok: true, deletedFiles, entry });
});

app.get("/api/usage", (req, res) => {
  res.json(localUsage.summary(Number(req.query.days || 30)));
});

app.get("/api/usage/export", (_req, res, next) => {
  const filePath = localUsage.exportPath();
  if (!filePath) {
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="open-studio-usage.jsonl"',
    );
    return res.send("");
  }
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="open-studio-usage.jsonl"',
  );
  const stream = fs.createReadStream(filePath);
  stream.on("error", next);
  stream.pipe(res);
});

app.delete("/api/usage", (_req, res) => {
  res.json({ ok: true, deleted: localUsage.clear() });
});

app.get("/api/settings/status", (req, res) => {
  res.json(credentials(getSessionId(req)).status);
});

app.post("/api/settings/key", async (req, res, next) => {
  try {
    const apiKey = typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";
    if (!/^sk-[-a-zA-Z0-9_]{1,512}$/.test(apiKey)) {
      return res.status(400).json({
        error: "The key must start with sk-.",
      });
    }

    const client = new OpenAI({ apiKey });
    const models = await client.models.list();
    checkedCredentials(req);
    const sessionId = sessionKeys.activate(apiKey, getSessionId(req));
    res.cookie(sessionCookie, sessionId, {
      httpOnly: true,
      sameSite: "strict",
      maxAge: sessionLifetime,
    });
    journal.write({
      level: "info",
      category: "settings",
      action: "api_key_activated",
      summary: "OpenAI API key tested and activated",
      sessionId,
      data: { modelsVisible: models.data.length },
    });

    res.json({
      ok: true,
      ...credentials(sessionId).status,
      message: "Valid key activated for this local session.",
      modelsVisible: models.data.length,
    });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/settings/key", (req, res) => {
  const sessionId = getSessionId(req);
  sessionKeys.remove(sessionId);
  res.clearCookie(sessionCookie, { httpOnly: true, sameSite: "strict" });
  journal.write({
    level: "info",
    category: "settings",
    action: "api_key_removed",
    summary: "Session API key removed",
    sessionId,
  });
  res.json({
    ok: true,
    ...credentials().status,
  });
});

app.post("/api/chat", async (req, res, next) => {
  const startedAt = Date.now();
  let prompt = "";
  let modelName = "";
  let assistantText = "";
  let sessionId: string | undefined;
  try {
    const client = getClient(req);
    const {
      message,
      model = "gpt-5.5",
      previousResponseId,
      instructions,
    } = req.body ?? {};

    prompt = String(message || "").trim();
    modelName = String(model);
    sessionId = getSessionId(req);

    if (!prompt) {
      return res.status(400).json({ error: "The message is empty." });
    }

    res.status(200);
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Cache-Control", "no-store, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const controller = new AbortController();
    const frame = (value: object) => JSON.stringify(value) + "\n";
    const emit = async (value: object) => {
      if (!res.write(frame(value))) await once(res, "drain", { signal: controller.signal });
    };
    const interrupted = (action: "disconnected" | "stream_error") => {
      journal.write({
        level: action === "disconnected" ? "warn" : "error",
        category: "chat",
        action,
        summary: action === "disconnected" ? "Chat client disconnected" : "Chat streaming error",
        sessionId,
        data: {
          model: modelName,
          durationMs: Date.now() - startedAt,
          ...contentData({ prompt, partialResponse: assistantText }),
        },
      });
    };
    res.once("close", () => {
      if (!res.writableEnded) {
        controller.abort();
        interrupted("disconnected");
      }
    });
    if (res.destroyed) return;
    const stream = await client.responses.create({
      model,
      input: prompt,
      instructions:
        String(instructions || "").trim() ||
        "You are a helpful, accurate, and natural assistant. Reply in the user's language.",
      previous_response_id: previousResponseId || undefined,
      stream: true,
      store: true,
    }, { signal: controller.signal });

    for await (const event of stream) {
      if (controller.signal.aborted) return;
      if (event.type === "response.output_text.delta" || event.type === "response.refusal.delta") {
        assistantText += event.delta;
        await emit({ type: "delta", text: event.delta });
      }

      if (event.type === "response.completed" || event.type === "response.incomplete") {
        if (event.type === "response.completed" || event.response.usage) {
          localUsage.recordText({
            category: "chat",
            operation: "response",
            model: modelName,
            usage: event.response.usage,
            details: { responseId: event.response.id },
          });
        }
        // Some streams omit deltas. Prefer the final visible snapshot and
        // transmit only its missing suffix if the original prefix matches.
        const final = finalChatText(event.response);
        if (final && final !== assistantText) {
          const suffix = final.startsWith(assistantText);
          const text = suffix ? final.slice(assistantText.length) : final;
          assistantText = final;
          await emit({ type: suffix ? "delta" : "replace", text });
        }
      }

      if (event.type === "response.completed") {
        if (!assistantText || !event.response.id) {
          interrupted("stream_error");
          res.end(frame({ type: "error", error: assistantText
            ? "The response identifier is missing." : "The model returned no text." }));
          return;
        }
        journal.write({
          level: "info",
          category: "chat",
          action: "completed",
          summary: `Chat response completed with ${modelName}`,
          sessionId,
          data: {
            model: modelName,
            responseId: event.response.id,
            usage: event.response.usage,
            durationMs: Date.now() - startedAt,
            ...contentData({
              prompt,
              response: assistantText,
            }),
          },
        });
        res.end(frame({ type: "done", responseId: event.response.id, usage: event.response.usage }));
        return;
      }

      if (event.type === "error" || event.type === "response.failed" || event.type === "response.incomplete") {
        const message = event.type === "error" ? event.message
          : event.type === "response.incomplete" ? "The model returned an incomplete response."
          : event.response.error?.message;
        interrupted("stream_error");
        res.end(frame({ type: "error", error: redactString(message || "Streaming error.") }));
        return;
      }
    }

    if (!controller.signal.aborted) {
      interrupted("stream_error");
      res.end(frame({ type: "error", error: "The chat stream closed before the response was complete." }));
    }
  } catch (error) {
    if (res.destroyed) return;
    if (res.headersSent) {
      const apiError = cleanApiError(error);
      journal.write({
        level: "error",
        category: "chat",
        action: "failed",
        summary: `Chat request failed · ${apiError.status}`,
        sessionId,
        data: {
          model: modelName,
          durationMs: Date.now() - startedAt,
          ...contentData({ prompt, partialResponse: assistantText }),
        },
      });
      res.write(
        `${JSON.stringify({ type: "error", error: apiError.message })}\n`,
      );
      return res.end();
    }
    next(error);
  }
});

app.post("/api/voice", upload.single("audio"), async (req, res, next) => {
  const startedAt = Date.now();
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No recording received." });
    }

    const client = getClient(req);
    const model = String(req.body.model || "gpt-5.5");
    const voice = String(req.body.voice || "marin");
    const previousResponseId = String(req.body.previousResponseId || "");
    const filename = req.file.originalname || "recording.webm";
    const sessionId = getSessionId(req);

    const transcription = await client.audio.transcriptions.create({
      model: "gpt-4o-transcribe",
      file: await toFile(req.file.buffer, filename, {
        type: req.file.mimetype || "audio/webm",
      }),
    });

    const response = await client.responses.create({
      model,
      input: transcription.text,
      previous_response_id: previousResponseId || undefined,
      instructions:
        "You are a warm and concise voice assistant. Reply naturally in the user's language with sentences that are easy to follow.",
      store: true,
    });

    const answer =
      response.output_text ||
      "I could not produce a voice response this time.";
    const speech = await client.audio.speech.create({
      model: "gpt-4o-mini-tts",
      voice: voice as
        | "alloy"
        | "ash"
        | "ballad"
        | "coral"
        | "echo"
        | "fable"
        | "nova"
        | "onyx"
        | "sage"
        | "shimmer"
        | "verse"
        | "marin"
        | "cedar",
      input: answer,
      instructions:
        "Speak naturally, clearly, and warmly. Use the language of the text.",
      response_format: "mp3",
    });

    const audio = Buffer.from(await speech.arrayBuffer()).toString("base64");
    localUsage.recordVoice({
      model,
      responseUsage: response.usage,
      transcriptionUsage:
        transcription.usage && "input_tokens" in transcription.usage
          ? transcription.usage
          : undefined,
      details: {
        responseId: response.id,
        voice,
      },
    });
    journal.write({
      level: "info",
      category: "voice",
      action: "completed",
      summary: `Voice response completed with ${model} and ${voice}`,
      sessionId,
      data: {
        model,
        voice,
        responseId: response.id,
        sourceAudioBytes: req.file.size,
        generatedAudioBytes: Buffer.byteLength(audio, "base64"),
        durationMs: Date.now() - startedAt,
        ...contentData({
          transcript: transcription.text,
          response: answer,
        }),
      },
    });
    res.json({
      transcript: transcription.text,
      answer,
      responseId: response.id,
      audio,
      mimeType: "audio/mpeg",
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/images/generate", async (req, res, next) => {
  const startedAt = Date.now();
  try {
    const client = getClient(req);
    const {
      prompt,
      model = "gpt-image-2",
      quality,
      size,
      outputFormat,
      outputCompression,
      background,
    } = req.body ?? {};

    if (!String(prompt || "").trim()) {
      return res.status(400).json({ error: "The image prompt is empty." });
    }

    const normalizedFormat = normalizeImageFormat(outputFormat);
    const normalizedQuality = normalizeImageQuality(quality);
    const normalizedSize = normalizeImageSize(size);
    const sessionId = getSessionId(req);
    const request: OpenAI.Images.ImageGenerateParamsNonStreaming = {
      model,
      prompt: String(prompt),
      quality: normalizedQuality,
      size: normalizedSize,
      output_format: normalizedFormat,
      background: normalizeImageBackground(background),
      ...(normalizedFormat === "png"
        ? {}
        : { output_compression: normalizeCompression(outputCompression) }),
    };
    const result = await client.images.generate(request);
    const image = result.data?.[0]?.b64_json;
    if (!image) throw new Error("The API did not return an image.");
    localUsage.recordImage({
      operation: "generation",
      model: String(model),
      usage: result.usage,
      details: {
        quality: result.quality || normalizedQuality,
        size: result.size || normalizedSize,
      },
    });
    journal.write({
      level: "info",
      category: "image",
      action: "generated",
      summary: `Image generated · ${normalizedSize} · ${normalizedQuality}`,
      sessionId,
      data: {
        model,
        quality: normalizedQuality,
        size: normalizedSize,
        outputFormat: normalizedFormat,
        background: normalizeImageBackground(background),
        outputCompression:
          normalizedFormat === "png"
            ? null
            : normalizeCompression(outputCompression),
        imageBytes: Buffer.byteLength(image, "base64"),
        durationMs: Date.now() - startedAt,
        ...contentData({ prompt: String(prompt) }),
      },
    });

    res.json({
      image,
      mimeType: `image/${normalizedFormat}`,
      usage: result.usage,
    });
  } catch (error) {
    next(error);
  }
});

app.post(
  "/api/images/edit",
  upload.fields([
    { name: "image", maxCount: 1 },
    { name: "reference", maxCount: 15 },
    { name: "mask", maxCount: 1 },
  ]),
  async (req, res, next) => {
    const startedAt = Date.now();
    try {
      const files = req.files as
        | Record<string, Express.Multer.File[]>
        | undefined;
      const imageFile = files?.image?.[0];
      const referenceFiles = files?.reference || [];
      const maskFile = files?.mask?.[0];
      const inputFiles = [
        ...(imageFile ? [imageFile] : []),
        ...referenceFiles,
      ];

      if (inputFiles.length === 0) {
        return res.status(400).json({
          error: "Add a source image or at least one reference image.",
        });
      }
      if (maskFile && !imageFile) {
        return res.status(400).json({
          error: "A selection mask requires a primary source image.",
        });
      }

      const prompt = String(req.body.prompt || "").trim();
      if (!prompt) {
        return res.status(400).json({ error: "Describe the edit." });
      }

      const client = getClient(req);
      const outputFormat = normalizeImageFormat(req.body.outputFormat);
      const quality = normalizeImageQuality(req.body.quality);
      const size = normalizeImageSize(req.body.size);
      const sessionId = getSessionId(req);
      const model = String(req.body.model || "gpt-image-2");
      const workflow =
        String(req.body.workflow) === "reference" ? "reference" : "edit";
      const imageUploads = await Promise.all(
        inputFiles.map((file) =>
          toFile(file.buffer, file.originalname, {
            type: file.mimetype,
          }),
        ),
      );
      const request: OpenAI.Images.ImageEditParamsNonStreaming = {
        model,
        image: imageUploads.length === 1 ? imageUploads[0] : imageUploads,
        prompt,
        quality,
        size,
        output_format: outputFormat,
        background: normalizeImageBackground(req.body.background),
        ...(outputFormat === "png"
          ? {}
          : {
              output_compression: normalizeCompression(
                req.body.outputCompression,
              ),
            }),
        ...(maskFile
          ? {
              mask: await toFile(maskFile.buffer, "mask.png", {
                type: "image/png",
              }),
            }
          : {}),
      };

      const result = await client.images.edit(request);
      const image = result.data?.[0]?.b64_json;
      if (!image) throw new Error("The API did not return an edited image.");
      localUsage.recordImage({
        operation: workflow === "reference" ? "reference" : "edit",
        model,
        usage: result.usage,
        details: {
          quality: result.quality || quality,
          size: result.size || size,
          referenceImages: referenceFiles.length,
          maskIncluded: Boolean(maskFile),
        },
      });
      journal.write({
        level: "info",
        category: "image",
        action: workflow === "reference" ? "referenced" : "edited",
        summary:
          workflow === "reference"
            ? `Image created from ${referenceFiles.length} reference(s) · ${size} · ${quality}`
            : `Image edited · ${size} · ${quality}`,
        sessionId,
        data: {
          model,
          quality,
          size,
          outputFormat,
          background: normalizeImageBackground(req.body.background),
          outputCompression:
            outputFormat === "png"
              ? null
              : normalizeCompression(req.body.outputCompression),
          sourceImage: imageFile
            ? {
                ...contentData({ name: imageFile.originalname }),
                mimeType: imageFile.mimetype,
                bytes: imageFile.size,
              }
            : null,
          referenceImages: referenceFiles.map((file) => ({
            ...contentData({ name: file.originalname }),
            mimeType: file.mimetype,
            bytes: file.size,
          })),
          maskIncluded: Boolean(maskFile),
          imageBytes: Buffer.byteLength(image, "base64"),
          durationMs: Date.now() - startedAt,
          ...contentData({ prompt }),
        },
      });

      res.json({
        image,
        mimeType: `image/${outputFormat}`,
        usage: result.usage,
      });
    } catch (error) {
      next(error);
    }
  },
);

const dirname = path.dirname(fileURLToPath(import.meta.url));
const distPath = path.resolve(dirname, "../dist");
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get(/.*/, (_req, res) => {
    res.sendFile(path.join(distPath, "index.html"));
  });
}

app.use(
  (error: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof SessionChanged && !res.headersSent) {
      res.setHeader("X-Open-Studio-Session-Changed", "1");
      return res.status(409).json({ error: "The active API key changed. Review Settings and try again." });
    }
    const apiError = cleanApiError(error);
    journal.write({
      level: "error",
      category: "api",
      action: "error",
      summary: `API request failed · ${apiError.status}`,
      sessionId: getSessionId(req),
      data: {
        method: req.method,
        path: req.originalUrl.split("?")[0],
        status: apiError.status,
        code: apiError.code,
        requestId: apiError.requestId,
      },
    });
    if (res.headersSent) return res.destroy();
    res.status(apiError.status).json({
      error: apiError.message,
      code: apiError.code,
      requestId: apiError.requestId,
    });
  },
);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(port, "127.0.0.1", () => {
    journal.write({
      level: "info",
      category: "server",
      action: "started",
      summary: `Open Studio API started on port ${port}`,
      data: {
        port,
        logDirectory: journal.directory,
        contentLogging: journal.contentLogging,
        maxFileBytes: journal.maxFileBytes,
        usageDirectory: localUsage.directory,
      },
    });
    console.log(`Open Studio API: http://127.0.0.1:${port}`);
  });
}
