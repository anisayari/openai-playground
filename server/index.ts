import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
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

const app = express();
const port = Number(process.env.PORT || 8787);
const sessionCookie = "open_studio_session";
const sessionKeys = new Map<string, string>();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

app.use(express.json({ limit: "4mb" }));
app.use(cookieParser());

function getSessionId(req: Request, res: Response) {
  const existing = req.cookies?.[sessionCookie] as string | undefined;
  if (existing) return existing;

  const sessionId = crypto.randomUUID();
  res.cookie(sessionCookie, sessionId, {
    httpOnly: true,
    sameSite: "strict",
    secure: false,
    maxAge: 1000 * 60 * 60 * 12,
  });
  return sessionId;
}

function getApiKey(req: Request, res: Response) {
  const sessionId = getSessionId(req, res);
  return sessionKeys.get(sessionId) || process.env.OPENAI_API_KEY;
}

function getClient(req: Request, res: Response) {
  const apiKey = getApiKey(req, res);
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
  if (error instanceof OpenAI.APIError) {
    return {
      status: error.status || 500,
      message: error.message,
      code: error.code,
      requestId: error.requestID,
    };
  }

  if (error instanceof Error) {
    const status = "status" in error ? Number(error.status) : 500;
    return { status, message: error.message };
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

app.get("/api/settings/status", (req, res) => {
  const sessionId = getSessionId(req, res);
  res.json({
    configured: Boolean(
      sessionKeys.get(sessionId) || process.env.OPENAI_API_KEY,
    ),
    source: sessionKeys.has(sessionId)
      ? "session"
      : process.env.OPENAI_API_KEY
        ? "environment"
        : "none",
  });
});

app.post("/api/settings/key", async (req, res, next) => {
  try {
    const apiKey = String(req.body?.apiKey || "").trim();
    if (!apiKey.startsWith("sk-")) {
      return res.status(400).json({
        error: "The key must start with sk-.",
      });
    }

    const client = new OpenAI({ apiKey });
    const models = await client.models.list();
    const sessionId = getSessionId(req, res);
    sessionKeys.set(sessionId, apiKey);

    res.json({
      ok: true,
      message: "Valid key activated for this local session.",
      modelsVisible: models.data.length,
    });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/settings/key", (req, res) => {
  const sessionId = getSessionId(req, res);
  sessionKeys.delete(sessionId);
  res.json({
    ok: true,
    configured: Boolean(process.env.OPENAI_API_KEY),
  });
});

app.post("/api/chat", async (req, res, next) => {
  try {
    const client = getClient(req, res);
    const {
      message,
      model = "gpt-5.5",
      previousResponseId,
      instructions,
    } = req.body ?? {};

    if (!String(message || "").trim()) {
      return res.status(400).json({ error: "The message is empty." });
    }

    res.status(200);
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const stream = await client.responses.create({
      model,
      input: String(message),
      instructions:
        String(instructions || "").trim() ||
        "You are a helpful, accurate, and natural assistant. Reply in the user's language.",
      previous_response_id: previousResponseId || undefined,
      stream: true,
      store: true,
    });

    for await (const event of stream) {
      if (event.type === "response.output_text.delta") {
        res.write(`${JSON.stringify({ type: "delta", text: event.delta })}\n`);
      }

      if (event.type === "response.completed") {
        res.write(
          `${JSON.stringify({
            type: "done",
            responseId: event.response.id,
            usage: event.response.usage,
          })}\n`,
        );
      }

      if (event.type === "error") {
        res.write(
          `${JSON.stringify({
            type: "error",
            error: event.message || "Streaming error.",
          })}\n`,
        );
      }
    }

    res.end();
  } catch (error) {
    if (res.headersSent) {
      const apiError = cleanApiError(error);
      res.write(
        `${JSON.stringify({ type: "error", error: apiError.message })}\n`,
      );
      return res.end();
    }
    next(error);
  }
});

app.post("/api/voice", upload.single("audio"), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No recording received." });
    }

    const client = getClient(req, res);
    const model = String(req.body.model || "gpt-5.5");
    const voice = String(req.body.voice || "marin");
    const previousResponseId = String(req.body.previousResponseId || "");
    const filename = req.file.originalname || "recording.webm";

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
  try {
    const client = getClient(req, res);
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
    const request: OpenAI.Images.ImageGenerateParamsNonStreaming = {
      model,
      prompt: String(prompt),
      quality: normalizeImageQuality(quality),
      size: normalizeImageSize(size),
      output_format: normalizedFormat,
      background: normalizeImageBackground(background),
      ...(normalizedFormat === "png"
        ? {}
        : { output_compression: normalizeCompression(outputCompression) }),
    };
    const result = await client.images.generate(request);
    const image = result.data?.[0]?.b64_json;
    if (!image) throw new Error("The API did not return an image.");

    res.json({
      image,
      mimeType: `image/${normalizedFormat}`,
    });
  } catch (error) {
    next(error);
  }
});

app.post(
  "/api/images/edit",
  upload.fields([
    { name: "image", maxCount: 1 },
    { name: "mask", maxCount: 1 },
  ]),
  async (req, res, next) => {
    try {
      const files = req.files as
        | Record<string, Express.Multer.File[]>
        | undefined;
      const imageFile = files?.image?.[0];
      const maskFile = files?.mask?.[0];

      if (!imageFile) {
        return res.status(400).json({ error: "Add an image to edit." });
      }

      const prompt = String(req.body.prompt || "").trim();
      if (!prompt) {
        return res.status(400).json({ error: "Describe the edit." });
      }

      const client = getClient(req, res);
      const outputFormat = normalizeImageFormat(req.body.outputFormat);
      const request: OpenAI.Images.ImageEditParamsNonStreaming = {
        model: String(req.body.model || "gpt-image-2"),
        image: await toFile(imageFile.buffer, imageFile.originalname, {
          type: imageFile.mimetype,
        }),
        prompt,
        quality: normalizeImageQuality(req.body.quality),
        size: normalizeImageSize(req.body.size),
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

      res.json({
        image,
        mimeType: `image/${outputFormat}`,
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
  (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const apiError = cleanApiError(error);
    console.error("[api]", apiError);
    res.status(apiError.status).json({
      error: apiError.message,
      code: apiError.code,
      requestId: apiError.requestId,
    });
  },
);

app.listen(port, "127.0.0.1", () => {
  console.log(`Open Studio API: http://127.0.0.1:${port}`);
});
