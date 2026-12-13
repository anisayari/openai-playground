import {
  ArrowDownToLine,
  ArrowUp,
  BarChart3,
  BoxSelect,
  Brush,
  Check,
  ChevronDown,
  CircleStop,
  FileText,
  History,
  Image as ImageIcon,
  Images,
  KeyRound,
  LoaderCircle,
  Menu,
  MessageSquareText,
  Mic,
  PanelLeftClose,
  Play,
  Plus,
  RotateCcw,
  Redo2,
  RefreshCw,
  Send,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  WandSparkles,
  X,
  Eraser,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { readChatStream } from "./chat-stream";
import { recordMicrophone, recordingFilename, type Recording } from "./microphone";
import ImageEditor, {
  type ImageEditorHandle,
  type ImageEditorHistory,
  type ImageSelectionTool,
} from "./ImageEditor";

const AssistantMarkdown = lazy(() => import("./AssistantMarkdown").catch(() => ({
  default: memo(({ text }: { text: string }) => <p>{text}</p>),
})));

type Mode = "chat" | "voice" | "image";
type Message = { id: string; role: "user" | "assistant"; content: string; interrupted?: boolean };
type VoiceTurn = { id: string; transcript: string; answer: string; audio: string };
type ApiStatus = {
  configured: boolean;
  source: "session" | "environment" | "none";
  revision: string;
};
type SessionRequest = (url: string, init: RequestInit) => Promise<Response>;
type JournalEntry = {
  id: string;
  timestamp: string;
  level: "info" | "warn" | "error";
  category: string;
  action: string;
  summary: string;
};
type JournalStatus = {
  directory: string;
  contentLogging: boolean;
  maxFileBytes: number;
  totalBytes: number;
  eventCount: number;
  lastEventAt: string | null;
  files: Array<{
    name: string;
    size: number;
    modifiedAt: string;
  }>;
};
type ReferenceImage = {
  id: string;
  file: File;
  preview: string;
};
type ImageIteration = {
  id: string;
  image: string;
  prompt: string;
  format: string;
  kind: "generated" | "referenced" | "edited";
};
type UsageCategory = "chat" | "voice" | "image";
type UsageBreakdown = {
  category: UsageCategory;
  color: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
};
type UsageSummary = {
  directory: string;
  filePath: string;
  days: number;
  failedWrites: number;
  invalidLines: number;
  pricingSnapshot: string;
  totals: {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
    partialCostRequests: number;
    unpricedRequests: number;
  };
  categories: UsageBreakdown[];
  daily: Array<{
    date: string;
    categories: Array<{
      category: UsageCategory;
      color: string;
      requests: number;
      tokens: number;
      estimatedCostUsd: number;
    }>;
  }>;
};

const modeItems = [
  { id: "chat" as const, label: "Chat", icon: MessageSquareText },
  { id: "voice" as const, label: "Voice", icon: Mic },
  { id: "image" as const, label: "Images", icon: ImageIcon },
];

const starterPrompts = [
  "Explain a complex topic in simple terms",
  "Help me structure a product idea",
  "Write a professional, natural-sounding message",
];

const voices = ["marin", "cedar", "coral", "alloy", "nova", "onyx"];

const imageSizeOptions = [
  { value: "auto", label: "Automatic" },
  { value: "1024x1024", label: "1024 × 1024 · Square" },
  { value: "1536x1024", label: "1536 × 1024 · Landscape 3:2" },
  { value: "1024x1536", label: "1024 × 1536 · Portrait 2:3" },
  { value: "1536x864", label: "1536 × 864 · Widescreen 16:9" },
  { value: "864x1536", label: "864 × 1536 · Vertical 9:16" },
  { value: "2048x2048", label: "2048 × 2048 · 2K square" },
  { value: "2048x1152", label: "2048 × 1152 · 2K landscape" },
  { value: "1152x2048", label: "1152 × 2048 · Portrait 2K" },
  { value: "2560x1440", label: "2560 × 1440 · QHD" },
  { value: "1440x2560", label: "1440 × 2560 · Vertical QHD" },
  { value: "3840x2160", label: "3840 × 2160 · 4K landscape" },
  { value: "2160x3840", label: "2160 × 3840 · 4K portrait" },
  { value: "custom", label: "Custom dimensions…" },
];

function validateImageSize(size: string) {
  if (size === "auto") return "";
  const match = /^(\d+)x(\d+)$/.exec(size);
  if (!match) return "Use the width × height format.";
  const width = Number(match[1]);
  const height = Number(match[2]);
  const pixels = width * height;
  const ratio = Math.max(width, height) / Math.min(width, height);

  if (width % 16 !== 0 || height % 16 !== 0) {
    return "Width and height must be multiples of 16.";
  }
  if (Math.max(width, height) > 3840) {
    return "Each side must be no larger than 3840 px.";
  }
  if (ratio > 3) return "The maximum aspect ratio is 3:1.";
  if (pixels < 655_360 || pixels > 8_294_400) {
    return "The image must contain between 655,360 and 8,294,400 pixels.";
  }
  return "";
}

function imageSizeLabel(size: string) {
  if (size === "auto") return "Auto format";
  const preset = imageSizeOptions.find((option) => option.value === size);
  return preset?.label.split(" · ")[1] || size.replace("x", " × ");
}

async function readError(response: Response) {
  try {
    const body = await response.json();
    return body.error || "The request failed.";
  } catch {
    return `The request failed (${response.status}).`;
  }
}

function dataUrlToFile(dataUrl: string, filename: string) {
  return fetch(dataUrl)
    .then((response) => response.blob())
    .then(
      (blob) =>
        new File([blob], filename, {
          type: blob.type || "image/png",
        }),
    );
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatTokens(tokens: number) {
  if (tokens < 1_000) return String(tokens);
  if (tokens < 1_000_000) {
    return `${(tokens / 1_000).toFixed(tokens < 10_000 ? 1 : 0)}K`;
  }
  return `${(tokens / 1_000_000).toFixed(2)}M`;
}

function formatUsd(value: number) {
  if (value === 0) return "$0.00";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

function usageCategoryLabel(category: UsageCategory) {
  return category === "chat"
    ? "Chat"
    : category === "voice"
      ? "Voice"
      : "Images";
}

function formatJournalTime(timestamp: string | null) {
  if (!timestamp) return "No events yet";
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(timestamp));
}

function readPreference(name: string) {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}

function App() {
  const [mode, setMode] = useState<Mode>("chat");
  const [workspaceSession, setWorkspaceSession] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [status, setStatus] = useState<ApiStatus>({
    configured: false,
    source: "none",
    revision: "none",
  });
  const activeStatus = useRef(status);
  const pendingStatus = useRef<AbortController | null>(null);
  const [toast, setToast] = useState("");

  const [model, setModel] = useState(
    () => readPreference("open-studio-model") || "gpt-5.5",
  );
  const [instructions, setInstructions] = useState(
    () =>
      readPreference("open-studio-instructions") ||
      "You are a helpful, accurate, and natural assistant. Reply in the user's language.",
  );
  const [voice, setVoice] = useState(
    () => readPreference("open-studio-voice") || "marin",
  );

  const acceptStatus = useCallback((next: ApiStatus) => {
    pendingStatus.current?.abort();
    const previous = activeStatus.current;
    if (previous.configured && previous.revision !== next.revision) {
      // The HttpOnly session cookie is shared across tabs. Never carry chat
      // IDs, recordings or image selections into a different account.
      setWorkspaceSession((value) => value + 1);
      setToast("API session changed. Previous workspaces have been cleared.");
    }
    activeStatus.current = next;
    setStatus(next);
  }, []);

  const refreshStatus = useCallback(() => {
    pendingStatus.current?.abort();
    const controller = new AbortController();
    pendingStatus.current = controller;
    fetch("/api/settings/status", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const next = await response.json();
        if (!controller.signal.aborted) acceptStatus(next);
      })
      .catch(() => undefined);
  }, [acceptStatus]);

  useEffect(() => {
    refreshStatus();
    window.addEventListener("focus", refreshStatus);
    return () => {
      pendingStatus.current?.abort();
      window.removeEventListener("focus", refreshStatus);
    };
  }, [refreshStatus]);

  const sessionRequest: SessionRequest = async (url, init) => {
    const headers = new Headers(init.headers);
    headers.set("X-Open-Studio-Revision", status.revision);
    const response = await fetch(url, { ...init, headers });
    if (response.status === 409 && response.headers.get("X-Open-Studio-Session-Changed") === "1") {
      // Refresh only the status. Never replay a billable action automatically.
      refreshStatus();
    }
    return response;
  };

  useEffect(() => {
    try {
      localStorage.setItem("open-studio-model", model);
      localStorage.setItem("open-studio-instructions", instructions);
      localStorage.setItem("open-studio-voice", voice);
    } catch {
      setToast("Browser storage unavailable. Preferences apply only to this page.");
    }
  }, [model, instructions, voice]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  function requireKey() {
    if (status.configured) return true;
    setSettingsOpen(true);
    setToast("Add your OpenAI API key first.");
    return false;
  }

  return (
    <div className={`app-shell ${sidebarOpen ? "" : "sidebar-collapsed"}`}>
      <aside className="sidebar">
        <div className="brand-row">
          <div className="brand-mark">
            <Sparkles size={17} />
          </div>
          <div className="brand-copy">
            <strong>Open Studio</strong>
            <span>Local playground</span>
          </div>
          <button
            className="icon-button sidebar-toggle"
            onClick={() => setSidebarOpen(false)}
            aria-label="Collapse menu"
          >
            <PanelLeftClose size={18} />
          </button>
        </div>

        <nav className="mode-nav" aria-label="Tools">
          <span className="nav-label">TOOLS</span>
          {modeItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`nav-item ${mode === item.id ? "active" : ""}`}
                aria-current={mode === item.id ? "page" : undefined}
                onClick={() => setMode(item.id)}
              >
                <Icon size={18} strokeWidth={1.8} />
                <span>{item.label}</span>
                {mode === item.id && (
                  <motion.span
                    layoutId="nav-dot"
                    className="nav-dot"
                    transition={{ type: "spring", stiffness: 460, damping: 34 }}
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-spacer" />

        <button
          className="connection-box"
          onClick={() => setSettingsOpen(true)}
        >
          <span
            className={`status-dot ${status.configured ? "connected" : ""}`}
          />
          <span>
            <strong>
              {status.configured ? "API connected" : "API key required"}
            </strong>
            <small>
              {status.source === "environment"
                ? "Environment variable"
                : status.configured
                  ? "Local session active"
                  : "Open settings"}
            </small>
          </span>
          <Settings size={17} />
        </button>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button
            className="icon-button menu-button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open menu"
          >
            <Menu size={19} />
          </button>
          <div className="page-identity">
            <span>
              {mode === "chat"
                ? "Conversation"
                : mode === "voice"
                  ? "Voice conversation"
                  : "Image studio"}
            </span>
            <small>
              {mode === "image" ? "GPT Image 2" : model}
            </small>
          </div>
          <div className="topbar-actions">
            <div className="model-badge">
              <span className="live-dot" />
              {status.configured ? "Ready" : "Not configured"}
            </div>
            <button
              className="icon-button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
            >
              <SlidersHorizontal size={18} />
            </button>
          </div>
        </header>

        {/* Keep chat in this tab only. Voice and image resources still unmount on exit. */}
        <div className="workspace" hidden={mode !== "chat"}>
          <ChatWorkspace
            key={workspaceSession}
            active={mode === "chat"}
            model={model}
            instructions={instructions}
            requireKey={requireKey}
            sessionRequest={sessionRequest}
          />
        </div>
        {mode !== "chat" && (
          <AnimatePresence mode="wait" key={workspaceSession}>
            <motion.div
              key={mode}
              className="workspace"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
            >
              {mode === "voice" ? (
                <VoiceWorkspace
                  model={model}
                  voice={voice}
                  requireKey={requireKey}
                  sessionRequest={sessionRequest}
                />
              ) : (
                <ImageWorkspace requireKey={requireKey} setToast={setToast} sessionRequest={sessionRequest} />
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      <nav className="mobile-nav">
        {modeItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              className={mode === item.id ? "active" : ""}
              aria-current={mode === item.id ? "page" : undefined}
              onClick={() => setMode(item.id)}
            >
              <Icon size={19} />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button onClick={() => setSettingsOpen(true)}>
          <Settings size={19} />
          <span>Settings</span>
        </button>
      </nav>

      <AnimatePresence>
        {settingsOpen && (
          <SettingsPanel
            status={status}
            setStatus={acceptStatus}
            sessionRequest={sessionRequest}
            close={() => setSettingsOpen(false)}
            model={model}
            setModel={setModel}
            instructions={instructions}
            setInstructions={setInstructions}
            voice={voice}
            setVoice={setVoice}
            setToast={setToast}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.div
            className="toast"
            role="status"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ChatWorkspace({
  active,
  model,
  instructions,
  requireKey,
  sessionRequest,
}: {
  active: boolean;
  model: string;
  instructions: string;
  requireKey: () => boolean;
  sessionRequest: SessionRequest;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [previousResponseId, setPreviousResponseId] = useState("");
  const messagesEnd = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    const stop = () => request.current?.abort();
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, []);

  useEffect(() => {
    if (!active) {
      request.current?.abort();
      return;
    }
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    messagesEnd.current?.scrollIntoView({ behavior: reduceMotion ? "instant" : "smooth" });
  }, [active, messages]);

  async function sendMessage(value = input) {
    const content = value.trim();
    if (!active || !content || request.current || !requireKey()) return;
    const controller = new AbortController();
    request.current = controller;

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content,
    };
    const assistantId = crypto.randomUUID();
    setMessages((current) => [
      ...current,
      userMessage,
      { id: assistantId, role: "assistant", content: "" },
    ]);
    setInput("");
    setLoading(true);
    setError("");

    try {
      const response = await sessionRequest("/api/chat", {
        signal: controller.signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: content,
          model,
          instructions,
          previousResponseId: previousResponseId || undefined,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      if (!response.body) throw new Error("The response stream is unavailable.");

      const update = (text: string, replace = false) => {
        setMessages((current) =>
          current.map((message) =>
            message.id === assistantId
              ? { ...message, content: replace ? text : message.content + text }
              : message,
          ),
        );
      };
      const id = await readChatStream(response.body, update, controller.signal, (text) => update(text, true));
      controller.signal.throwIfAborted();
      setPreviousResponseId(id);
    } catch (caught) {
      const message = controller.signal.aborted
        ? "Response stopped."
        : caught instanceof Error ? caught.message : "Chat failed.";
      setError(message);
      setMessages((current) =>
        current
          .filter((item) => item.id !== assistantId || item.content)
          .map((item) => item.id === assistantId ? { ...item, interrupted: true } : item),
      );
    } finally {
      request.current = null;
      setLoading(false);
      // Finishing a request must not steal focus from Settings or another tool.
      const input = inputRef.current;
      if (input?.closest(".composer")?.contains(document.activeElement)) input.focus();
    }
  }

  function resetChat() {
    setMessages([]);
    setInput("");
    inputRef.current?.focus();
    setPreviousResponseId("");
    setError("");
  }

  return (
    <section className="chat-workspace">
      <div className="conversation">
        {messages.length === 0 ? (
          <div className="empty-state">
            <motion.div
              className="empty-orb"
              initial={{ scale: 0.92, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.4 }}
            >
              <Sparkles size={28} />
            </motion.div>
            <h1>What would you like to explore?</h1>
            <p>
              Ask a question, develop an idea, or request an analysis. The
              conversation keeps its context.
            </p>
            <div className="starter-list">
              {starterPrompts.map((prompt) => (
                <button key={prompt} onClick={() => sendMessage(prompt)}>
                  <span>{prompt}</span>
                  <ArrowUp size={16} />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="message-list">
            <div className="conversation-actions">
              <button className="quiet-button" onClick={resetChat} disabled={loading}>
                <Plus size={15} />
                New conversation
              </button>
            </div>
            {messages.map((message) => (
              <article
                key={message.id}
                className={`message ${message.role}`}
              >
                <div className="message-author">
                  {message.role === "user" ? "You" : "Open Studio"}
                  {message.interrupted && " · Incomplete"}
                </div>
                <div className="message-content">
                  {message.role === "assistant" ? (
                    message.content ? (
                      <Suspense fallback={<p>{message.content}</p>}>
                        <AssistantMarkdown text={message.content} />
                      </Suspense>
                    ) : (
                      <span className="typing">
                        <i />
                        <i />
                        <i />
                      </span>
                    )
                  ) : (
                    <p>{message.content}</p>
                  )}
                </div>
              </article>
            ))}
            <div ref={messagesEnd} />
          </div>
        )}
      </div>

      <div className="composer-wrap">
        {error && <div role="alert" className="inline-error">{error}</div>}
        <div className="composer">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                sendMessage();
              }
            }}
            aria-label="Message"
            placeholder="Send a message…"
            rows={1}
          />
          <div className="composer-footer">
            <span>Enter to send · Shift + Enter for a new line</span>
            <button
              className="send-button"
              onClick={() => loading ? request.current?.abort() : sendMessage()}
              disabled={!loading && !input.trim()}
              aria-label={loading ? "Stop response" : "Send"}
            >
              {loading ? (
                <CircleStop size={18} />
              ) : (
                <Send size={17} />
              )}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

function VoiceWorkspace({
  model,
  voice,
  requireKey,
  sessionRequest,
}: {
  model: string;
  voice: string;
  requireKey: () => boolean;
  sessionRequest: SessionRequest;
}) {
  const [recording, setRecording] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [turns, setTurns] = useState<VoiceTurn[]>([]);
  const [error, setError] = useState("");
  const [previousResponseId, setPreviousResponseId] = useState("");
  const [starting, setStarting] = useState(false);
  const recorder = useRef<Recording | undefined>(undefined);
  const request = useRef<AbortController | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  function cancelRecording() {
    request.current?.abort();
    request.current = null;
    recorder.current = undefined;
    setStarting(false);
    setRecording(false);
    setProcessing(false);
  }

  async function startRecording() {
    if (request.current || !requireKey()) return;
    audio.current?.pause();
    const controller = new AbortController();
    request.current = controller;
    setStarting(true);
    setError("");
    try {
      const session = await recordMicrophone(
        controller.signal,
        (blob) => void sendVoice(blob, controller.signal),
        (message) => {
          cancelRecording();
          setError(message);
        },
      );
      if (controller.signal.aborted) return;
      recorder.current = session;
      setStarting(false);
      setRecording(true);
    } catch {
      if (controller.signal.aborted) return;
      cancelRecording();
      setError("The microphone is unavailable. Allow access in your browser.");
    }
  }

  function stopRecording() {
    recorder.current?.finish();
    setRecording(false);
    setProcessing(true);
  }

  function playReply(url: string) {
    audio.current?.pause();
    audio.current = new Audio(url);
    void audio.current.play().catch(() => undefined);
  }

  async function sendVoice(blob: Blob, signal: AbortSignal) {
    try {
      const form = new FormData();
      form.append("audio", blob, recordingFilename(blob.type));
      form.append("model", model);
      form.append("voice", voice);
      if (previousResponseId) {
        form.append("previousResponseId", previousResponseId);
      }
      const response = await sessionRequest("/api/voice", { method: "POST", body: form, signal });
      if (!response.ok) throw new Error(await readError(response));
      const result = await response.json();
      if (signal.aborted) return;
      const audioUrl = `data:${result.mimeType};base64,${result.audio}`;
      setPreviousResponseId(result.responseId);
      setTurns((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          transcript: result.transcript,
          answer: result.answer,
          audio: audioUrl,
        },
      ]);
      playReply(audioUrl);
    } catch (caught) {
      if (signal.aborted) return;
      setError(
        caught instanceof Error ? caught.message : "The conversation failed.",
      );
    } finally {
      if (!signal.aborted) {
        request.current = null;
        recorder.current = undefined;
        setProcessing(false);
      }
    }
  }

  useEffect(() => () => {
    request.current?.abort();
    audio.current?.pause();
  }, []);

  return (
    <section className="voice-workspace">
      <div className="voice-stage">
        <div className="voice-heading">
          <span className="eyebrow">VOICE MODE</span>
          <h1>
            {recording
              ? "Listening"
              : processing
                ? "Preparing the response"
                : starting ? "Waiting for microphone access" : "Press, then speak"}
          </h1>
          <p>
            Your voice is transcribed, understood, and answered with an
            AI-generated voice.
          </p>
        </div>

        <div
          className={`voice-visual ${recording ? "recording" : ""} ${processing ? "processing" : ""}`}
        >
          <div className="voice-ring ring-one" />
          <div className="voice-ring ring-two" />
          <button
            className="mic-button"
            onClick={recording ? stopRecording : startRecording}
            disabled={starting || processing}
            aria-label={recording ? "Stop recording and send" : "Speak"}
          >
            {starting || processing ? (
              <LoaderCircle className="spin" size={30} />
            ) : recording ? (
              <CircleStop size={30} />
            ) : (
              <Mic size={30} />
            )}
          </button>
          <div className="waveform" aria-hidden="true">
            {Array.from({ length: 17 }, (_, index) => (
              <i key={index} style={{ animationDelay: `${index * 45}ms` }} />
            ))}
          </div>
        </div>

        <span className="voice-action-label">
          {recording
            ? "Press to finish and send"
            : processing
              ? "Transcription · Response · Speech"
              : `Voice ${voice}`}
        </span>
        {(recording || starting) && (
          <button type="button" className="quiet-button" onClick={cancelRecording}>
            Discard recording
          </button>
        )}
        {error && <div role="alert" className="inline-error voice-error">{error}</div>}
      </div>

      <aside className="voice-history">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">TRANSCRIPTION</span>
            <h2>Current conversation</h2>
          </div>
          {turns.length > 0 && (
            <button
              className="icon-button"
              onClick={() => {
                audio.current?.pause();
                setTurns([]);
                setPreviousResponseId("");
              }}
              disabled={recording || starting || processing}
              aria-label="Clear"
            >
              <Trash2 size={17} />
            </button>
          )}
        </div>
        {turns.length === 0 ? (
          <div className="history-empty">
            <Volume2 size={22} />
            <p>Transcripts and responses will appear here.</p>
          </div>
        ) : (
          <div className="voice-turns">
            {turns.map((turn) => (
              <article key={turn.id} className="voice-turn">
                <div>
                  <span>You</span>
                  <p>{turn.transcript}</p>
                </div>
                <div>
                  <span>Open Studio</span>
                  <p>{turn.answer}</p>
                  <button
                    className="audio-replay"
                    onClick={() => playReply(turn.audio)}
                  >
                    <Play size={14} fill="currentColor" />
                    Replay
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </aside>
    </section>
  );
}

function ImageWorkspace({
  requireKey,
  sessionRequest,
  setToast,
}: {
  requireKey: () => boolean;
  sessionRequest: SessionRequest;
  setToast: (message: string) => void;
}) {
  const [tab, setTab] = useState<"generate" | "edit">("generate");
  const [prompt, setPrompt] = useState("");
  const [quality, setQuality] = useState("auto");
  const [sizePreset, setSizePreset] = useState("1024x1024");
  const [customWidth, setCustomWidth] = useState(1920);
  const [customHeight, setCustomHeight] = useState(1088);
  const [outputFormat, setOutputFormat] = useState("png");
  const [outputCompression, setOutputCompression] = useState(90);
  const [background, setBackground] = useState("auto");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [resultFormat, setResultFormat] = useState("png");
  const [source, setSource] = useState("");
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [brushSize, setBrushSize] = useState(8);
  const [selectionTool, setSelectionTool] =
    useState<ImageSelectionTool>("brush");
  const [selectionMode, setSelectionMode] = useState<"select" | "erase">(
    "select",
  );
  const [editorHistory, setEditorHistory] = useState<ImageEditorHistory>({
    canUndo: false,
    canRedo: false,
    hasSelection: false,
  });
  const [references, setReferences] = useState<ReferenceImage[]>([]);
  const [iterations, setIterations] = useState<ImageIteration[]>([]);
  const [activeIterationId, setActiveIterationId] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const referenceInput = useRef<HTMLInputElement>(null);
  const referenceUrls = useRef(new Set<string>());
  const editorRef = useRef<ImageEditorHandle>(null);
  const imageRequest = useRef<AbortController | null>(null);
  const sourceReader = useRef<FileReader | null>(null);
  const [readingSource, setReadingSource] = useState(false);

  const size =
    sizePreset === "custom"
      ? `${customWidth}x${customHeight}`
      : sizePreset;
  const sizeError = validateImageSize(size);
  const downloadExtension = resultFormat === "jpeg" ? "jpg" : resultFormat;

  useEffect(
    () => () => {
      imageRequest.current?.abort();
      cancelSourceRead();
      for (const url of referenceUrls.current) URL.revokeObjectURL(url);
    },
    [],
  );

  function cancelSourceRead() {
    const reader = sourceReader.current;
    sourceReader.current = null;
    reader?.abort();
  }

  function activateSource(image: string, file: File | null) {
    cancelSourceRead();
    setReadingSource(false);
    setSource(image);
    setSourceFile(file);
    setResult("");
    setTab("edit");
    setSelectionMode("select");
    editorRef.current?.clearMask();
    setError("");
  }

  function chooseFile(file?: File) {
    if (!file || imageRequest.current) return;
    cancelSourceRead();
    setReadingSource(false);
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setError("Choose a PNG, JPEG, or WebP image.");
      return;
    }
    if (!file.size || file.size > 25 * 1024 * 1024) {
      setError("Choose a non-empty image up to 25 MB.");
      return;
    }
    const reader = new FileReader();
    sourceReader.current = reader;
    setReadingSource(true);
    reader.onerror = () => {
      if (sourceReader.current !== reader) return;
      sourceReader.current = null;
      setReadingSource(false);
      setError("Could not read the image. Choose a valid PNG, JPEG, or WebP file.");
    };
    reader.onload = async () => {
      if (sourceReader.current !== reader) return;
      const image = new Image();
      image.src = String(reader.result);
      try {
        await image.decode();
        if (sourceReader.current === reader) {
          activateSource(image.src, file);
          setActiveIterationId("");
        }
      } catch {
        if (sourceReader.current === reader) {
          sourceReader.current = null;
          setReadingSource(false);
          setError("Could not decode the image. Your previous source is unchanged.");
        }
      }
    };
    reader.readAsDataURL(file);
  }

  function addReferenceFiles(files?: FileList | File[]) {
    if (!files) return;
    const imageFiles = Array.from(files).filter((file) =>
      file.type.startsWith("image/"),
    );
    const available = Math.max(0, 15 - references.length);
    const additions = imageFiles.slice(0, available).map((file) => {
      const preview = URL.createObjectURL(file);
      referenceUrls.current.add(preview);
      return {
        id: crypto.randomUUID(),
        file,
        preview,
      };
    });

    if (additions.length === 0) {
      setError(
        available === 0
          ? "You can add up to 15 reference images."
          : "Choose PNG, JPEG, or WebP reference images.",
      );
      return;
    }
    setReferences((current) => [...current, ...additions]);
    setError(
      imageFiles.length > available
        ? "Only the first 15 reference images were added."
        : "",
    );
  }

  function removeReference(id: string) {
    setReferences((current) =>
      current.filter((reference) => {
        if (reference.id !== id) return true;
        URL.revokeObjectURL(reference.preview);
        referenceUrls.current.delete(reference.preview);
        return false;
      }),
    );
  }

  function registerIteration(
    image: string,
    format: string,
    kind: ImageIteration["kind"],
  ) {
    const iteration: ImageIteration = {
      id: crypto.randomUUID(),
      image,
      prompt: prompt.trim(),
      format,
      kind,
    };
    setIterations((current) => [...current, iteration].slice(-12));
    setActiveIterationId(iteration.id);
  }

  function appendImageOptions(form: FormData) {
    form.append("prompt", prompt);
    form.append("quality", quality);
    form.append("size", size);
    form.append("model", "gpt-image-2");
    form.append("outputFormat", outputFormat);
    form.append("outputCompression", String(outputCompression));
    form.append("background", background);
  }

  async function generateImage() {
    if (!prompt.trim() || sourceReader.current || imageRequest.current || !requireKey()) return;
    const controller = new AbortController();
    imageRequest.current = controller;
    setLoading(true);
    setError("");
    try {
      const response =
        references.length > 0
          ? await (() => {
              const form = new FormData();
              for (const reference of references) {
                form.append("reference", reference.file);
              }
              appendImageOptions(form);
              form.append("workflow", "reference");
              return sessionRequest("/api/images/edit", {
                method: "POST", signal: controller.signal,
                body: form,
              });
            })()
          : await sessionRequest("/api/images/generate", {
              method: "POST", signal: controller.signal,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                prompt,
                quality,
                size,
                model: "gpt-image-2",
                outputFormat,
                outputCompression,
                background,
              }),
            });
      if (!response.ok) throw new Error(await readError(response));
      const data = await response.json();
      controller.signal.throwIfAborted();
      const image = `data:${data.mimeType};base64,${data.image}`;
      setResult(image);
      setResultFormat(outputFormat);
      setSource(image);
      setSourceFile(null);
      editorRef.current?.clearMask();
      registerIteration(
        image,
        outputFormat,
        references.length > 0 ? "referenced" : "generated",
      );
      setToast(
        references.length > 0
          ? "Image created from your references."
          : "Image generated. You can now edit it.",
      );
    } catch (caught) {
      if (controller.signal.aborted) return;
      setError(
        caught instanceof Error ? caught.message : "Image generation failed.",
      );
    } finally {
      imageRequest.current = null;
      setLoading(false);
    }
  }

  async function editImage() {
    if (!source || !prompt.trim() || sourceReader.current || imageRequest.current || !requireKey()) return;
    const controller = new AbortController();
    imageRequest.current = controller;
    setLoading(true);
    setError("");
    try {
      if (!editorRef.current) throw new Error("Wait for the image editor before submitting.");
      const mask = await editorRef.current.getMaskBlob();
      controller.signal.throwIfAborted();
      const extension = source.startsWith("data:image/jpeg;") ? "jpg"
        : source.startsWith("data:image/webp;") ? "webp" : "png";
      const imageFile = sourceFile || await dataUrlToFile(source, `source-image.${extension}`);
      controller.signal.throwIfAborted();
      const form = new FormData();
      form.append("image", imageFile);
      for (const reference of references) {
        form.append("reference", reference.file);
      }
      if (mask) form.append("mask", mask, "mask.png");
      appendImageOptions(form);
      form.append("workflow", "edit");

      const response = await sessionRequest("/api/images/edit", {
        method: "POST", signal: controller.signal,
        body: form,
      });
      if (!response.ok) throw new Error(await readError(response));
      const data = await response.json();
      controller.signal.throwIfAborted();
      const image = `data:${data.mimeType};base64,${data.image}`;
      setResult(image);
      setResultFormat(outputFormat);
      registerIteration(image, outputFormat, "edited");
      setToast("Edit completed.");
    } catch (caught) {
      if (controller.signal.aborted) return;
      setError(
        caught instanceof Error ? caught.message : "Image editing failed.",
      );
    } finally {
      imageRequest.current = null;
      setLoading(false);
    }
  }

  function useResultAsSource() {
    if (!result || imageRequest.current) return;
    activateSource(result, null);
    setToast("The result is now the new source image.");
  }

  function showIteration(iteration: ImageIteration) {
    setResult(iteration.image);
    setResultFormat(iteration.format);
    setActiveIterationId(iteration.id);
  }

  function branchFromIteration(iteration: ImageIteration) {
    if (imageRequest.current) return;
    activateSource(iteration.image, null);
    setActiveIterationId(iteration.id);
    setToast("Iteration loaded as the new editable source.");
  }

  return (
    <section className="image-workspace">
      <div className="image-canvas-area">
        <div className="image-toolbar">
          <div className="segmented-control">
            <button
              className={tab === "generate" ? "active" : ""}
              onClick={() => setTab("generate")}
            >
              <WandSparkles size={16} />
              Generate
            </button>
            <button
              className={tab === "edit" ? "active" : ""}
              onClick={() => setTab("edit")}
            >
              <Brush size={16} />
              Edit
            </button>
          </div>
          <div className="canvas-meta">
            {imageSizeLabel(size)} · {quality} · {outputFormat.toUpperCase()}
          </div>
        </div>

        <div
          className={`canvas-stage ${source || result ? "has-image" : ""}`}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            chooseFile(event.dataTransfer.files[0]);
          }}
        >
          {/* Keep the mask and its undo history attached to the same source. */}
          {source && (
            <div className={`editor-layout ${result ? "with-result" : ""}`}
              style={tab === "edit" ? undefined : { display: "none" }}>
              <div className="editor-pane">
                <span className="image-caption">SOURCE + SELECTION</span>
                <ImageEditor
                  ref={editorRef}
                  source={source}
                  brushSize={brushSize}
                  tool={selectionTool}
                  mode={selectionMode}
                  onHistoryChange={setEditorHistory}
                />
              </div>
              {result && (
                <motion.div
                  className="editor-pane result-pane"
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                >
                  <span className="image-caption">RESULT</span>
                  <img src={result} alt="Edited result" />
                </motion.div>
              )}
            </div>
          )}
          {tab === "edit" && source ? null : result ? (
            <motion.div
              className="generated-result"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
            >
              <img src={result} alt="Generated image" />
            </motion.div>
          ) : (
            <button
              className="drop-zone"
              onClick={() => tab === "edit" && fileInput.current?.click()}
            >
              <div className="drop-icon">
                {tab === "generate" ? (
                  <Sparkles size={25} />
                ) : (
                  <Upload size={25} />
                )}
              </div>
              <h2>
                {tab === "generate"
                  ? "Describe the image you want to create"
                  : "Drop an image to edit"}
              </h2>
              <p>
                {tab === "generate"
                  ? references.length > 0
                    ? `${references.length} reference image${references.length === 1 ? "" : "s"} ready. Describe how they should be combined or transformed.`
                    : "The result will appear here and can be edited afterward."
                  : "PNG, JPEG, or WebP. Paint the area you want to change."}
              </p>
              {tab === "edit" && <span>Choose an image</span>}
            </button>
          )}
        </div>

        <input
          ref={fileInput}
          className="hidden-input"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(event) => {
            chooseFile(event.currentTarget.files?.[0]);
            event.currentTarget.value = "";
          }}
        />
        <input
          ref={referenceInput}
          className="hidden-input"
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp"
          onChange={(event) => {
            addReferenceFiles(event.target.files || undefined);
            event.currentTarget.value = "";
          }}
        />

        <div className="image-footer">
          {(source || result) && (
            <div className="image-action-bar">
              <button
                className="quiet-button"
                onClick={() => fileInput.current?.click()}
                disabled={loading}
              >
                <Upload size={15} />
                Source
              </button>
              {tab === "edit" && source && (
                <>
                  <div className="selection-tools">
                    <button
                      className={selectionTool === "brush" ? "active" : ""}
                      onClick={() => setSelectionTool("brush")}
                      title="Brush selection"
                    >
                      <Brush size={14} />
                    </button>
                    <button
                      className={selectionTool === "rectangle" ? "active" : ""}
                      onClick={() => setSelectionTool("rectangle")}
                      title="Rectangle selection"
                    >
                      <BoxSelect size={14} />
                    </button>
                    <button
                      className={selectionMode === "erase" ? "active" : ""}
                      onClick={() =>
                        setSelectionMode((current) =>
                          current === "erase" ? "select" : "erase",
                        )
                      }
                      title="Erase from selection"
                    >
                      <Eraser size={14} />
                    </button>
                  </div>
                  {selectionTool === "brush" && (
                    <label className="brush-control">
                      <input
                        type="range"
                        min="2"
                        max="18"
                        value={brushSize}
                        onChange={(event) =>
                          setBrushSize(Number(event.target.value))
                        }
                        aria-label="Brush size"
                      />
                    </label>
                  )}
                  <div className="selection-history-actions">
                    <button
                      onClick={() => editorRef.current?.undo()}
                      disabled={!editorHistory.canUndo}
                      title="Undo selection"
                    >
                      <Undo2 size={14} />
                    </button>
                    <button
                      onClick={() => editorRef.current?.redo()}
                      disabled={!editorHistory.canRedo}
                      title="Redo selection"
                    >
                      <Redo2 size={14} />
                    </button>
                    <button
                      onClick={() => editorRef.current?.clearMask()}
                      disabled={!editorHistory.canUndo && !editorHistory.canRedo}
                      title="Clear selection"
                    >
                      <RotateCcw size={14} />
                    </button>
                  </div>
                </>
              )}
              <div className="action-spacer" />
              {result && (
                <>
                  <a
                    className="quiet-button"
                    href={result}
                    download={`open-studio-image.${downloadExtension}`}
                  >
                    <ArrowDownToLine size={15} />
                    Download
                  </a>
                  <button className="quiet-button" onClick={useResultAsSource} disabled={loading}>
                    <Check size={15} />
                    Iterate from result
                  </button>
                </>
              )}
            </div>
          )}

          {iterations.length > 0 && (
            <div className="iteration-strip">
              <div className="iteration-heading">
                <span>ITERATIONS</span>
                <button
                  type="button"
                  onClick={() => {
                    setIterations([]);
                    setActiveIterationId("");
                  }}
                >
                  Clear
                </button>
              </div>
              <div className="iteration-list">
                {iterations.map((iteration, index) => (
                  <article
                    key={iteration.id}
                    className={
                      activeIterationId === iteration.id ? "active" : ""
                    }
                  >
                    <button
                      className="iteration-preview"
                      onClick={() => showIteration(iteration)}
                      title={iteration.prompt}
                    >
                      <img
                        src={iteration.image}
                        alt={`Iteration ${index + 1}`}
                      />
                      <span>{index + 1}</span>
                    </button>
                    <button
                      className="iteration-branch"
                      onClick={() => branchFromIteration(iteration)}
                      disabled={loading}
                    >
                      Edit
                    </button>
                  </article>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <aside className="image-controls">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">
              {tab === "generate" ? "CREATE" : "EDIT"}
            </span>
            <h2>
              {tab === "generate" ? "New image" : "Edit image"}
            </h2>
          </div>
        </div>

        <div className="reference-section">
          <div className="reference-heading">
            <div>
              <span>REFERENCE IMAGES</span>
              <small>Style, subject, product, character, or composition</small>
            </div>
            <button
              className="quiet-button"
              type="button"
              onClick={() => referenceInput.current?.click()}
              disabled={references.length >= 15}
            >
              <Plus size={14} />
              Add
            </button>
          </div>
          {references.length === 0 ? (
            <button
              className="reference-empty"
              type="button"
              onClick={() => referenceInput.current?.click()}
            >
              <Images size={18} />
              Add up to 15 images to guide generation or editing
            </button>
          ) : (
            <div className="reference-grid">
              {references.map((reference, index) => (
                <div key={reference.id} className="reference-thumbnail">
                  <img
                    src={reference.preview}
                    alt={`Reference ${index + 1}`}
                  />
                  <span>{index + 1}</span>
                  <button
                    type="button"
                    onClick={() => removeReference(reference.id)}
                    aria-label={`Remove reference ${index + 1}`}
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <label className="field">
          <span>
            {tab === "generate"
              ? "Describe your image"
              : "What should change?"}
          </span>
          <textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            rows={7}
            placeholder={
              tab === "generate"
                ? references.length > 0
                  ? "Create a campaign image using the product from reference 1 and the lighting from reference 2…"
                  : "A minimalist editorial photograph of futuristic architecture at sunrise…"
                : "Replace the sky with a golden sunset and keep everything else unchanged…"
            }
          />
          <small>
            Be specific about the subject, style, lighting, and anything that
            must remain unchanged.
          </small>
        </label>

        <label className="field">
          <span>Dimensions</span>
          <select
            value={sizePreset}
            onChange={(event) => setSizePreset(event.target.value)}
          >
            {imageSizeOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <ChevronDown className="select-icon" size={16} />
        </label>

        {sizePreset === "custom" && (
          <div className="custom-size-block">
            <div className="custom-size-grid">
              <label className="field">
                <span>Width</span>
                <input
                  type="number"
                  min="16"
                  max="3840"
                  step="16"
                  value={customWidth}
                  onChange={(event) =>
                    setCustomWidth(Number(event.target.value))
                  }
                />
              </label>
              <span className="dimension-separator">×</span>
              <label className="field">
                <span>Height</span>
                <input
                  type="number"
                  min="16"
                  max="3840"
                  step="16"
                  value={customHeight}
                  onChange={(event) =>
                    setCustomHeight(Number(event.target.value))
                  }
                />
              </label>
            </div>
            <small className={sizeError ? "constraint-error" : ""}>
              {sizeError ||
                "Multiples of 16 · maximum 3:1 ratio · 8.29 Mpx maximum"}
            </small>
          </div>
        )}

        <div className="control-grid">
          <label className="field">
            <span>Quality</span>
            <select
              value={quality}
              onChange={(event) => setQuality(event.target.value)}
            >
              <option value="auto">Auto · recommended</option>
              <option value="low">Low · fast</option>
              <option value="medium">Medium · balanced</option>
              <option value="high">High · maximum</option>
            </select>
            <ChevronDown className="select-icon" size={16} />
          </label>
          <label className="field">
            <span>File</span>
            <select
              value={outputFormat}
              onChange={(event) => setOutputFormat(event.target.value)}
            >
              <option value="png">PNG · lossless</option>
              <option value="jpeg">JPEG · fast</option>
              <option value="webp">WebP · compact</option>
            </select>
            <ChevronDown className="select-icon" size={16} />
          </label>
        </div>

        <div className="control-grid">
          <label className="field">
            <span>Background</span>
            <select
              value={background}
              onChange={(event) => setBackground(event.target.value)}
            >
              <option value="auto">Automatic</option>
              <option value="opaque">Opaque</option>
            </select>
            <ChevronDown className="select-icon" size={16} />
          </label>
          <div className={`field compression-field ${outputFormat === "png" ? "disabled" : ""}`}>
            <span>Compression · {outputCompression}%</span>
            <input
              type="range"
              min="0"
              max="100"
              step="5"
              value={outputCompression}
              disabled={outputFormat === "png"}
              onChange={(event) =>
                setOutputCompression(Number(event.target.value))
              }
            />
            <small>
              {outputFormat === "png"
                ? "Available for JPEG and WebP"
                : "0 to 100 depending on the desired level"}
            </small>
          </div>
        </div>

        {tab === "edit" && !source && (
          <button
            className="secondary-button full-width"
            onClick={() => fileInput.current?.click()}
          >
            <Upload size={17} />
            Choose source image
          </button>
        )}

        {readingSource && <p role="status">Reading source image…</p>}
        {error && <div role="alert" className="inline-error">{error}</div>}

        <button
          className="primary-button full-width"
          disabled={
            loading ||
            readingSource ||
            !prompt.trim() ||
            Boolean(sizeError) ||
            (tab === "edit" && !source)
          }
          onClick={tab === "generate" ? generateImage : editImage}
        >
          {loading ? (
            <LoaderCircle className="spin" size={18} />
          ) : tab === "generate" ? (
            <Sparkles size={18} />
          ) : (
            <Brush size={18} />
          )}
          {loading
            ? "Creating…"
            : tab === "generate"
              ? references.length > 0
                ? "Generate from references"
                : "Generate image"
              : "Apply edit"}
        </button>

        <p className="cost-note">
          References are processed at high fidelity and can increase input
          tokens. Usage and estimated cost are saved locally in Settings.
        </p>
      </aside>
    </section>
  );
}

function SettingsPanel({
  status,
  setStatus,
  sessionRequest,
  close,
  model,
  setModel,
  instructions,
  setInstructions,
  voice,
  setVoice,
  setToast,
}: {
  status: ApiStatus;
  setStatus: (status: ApiStatus) => void;
  sessionRequest: SessionRequest;
  close: () => void;
  model: string;
  setModel: (model: string) => void;
  instructions: string;
  setInstructions: (instructions: string) => void;
  voice: string;
  setVoice: (voice: string) => void;
  setToast: (message: string) => void;
}) {
  const [apiKey, setApiKey] = useState("");
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const [journalStatus, setJournalStatus] = useState<JournalStatus | null>(null);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [journalLoading, setJournalLoading] = useState(true);
  const [journalError, setJournalError] = useState("");
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [usageDays, setUsageDays] = useState(30);
  const [usageMetric, setUsageMetric] = useState<"cost" | "tokens">("cost");
  const [usageLoading, setUsageLoading] = useState(true);
  const [usageError, setUsageError] = useState("");
  const usageRequest = useRef<AbortController | null>(null);
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    const opener = document.activeElement;
    panel.current?.querySelector("button")?.focus();
    const background = document.querySelectorAll<HTMLElement>(".sidebar, .main-area, .mobile-nav");
    background.forEach((element) => { element.inert = true; });
    return () => {
      background.forEach((element) => { element.inert = false; });
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  useEffect(() => {
    // A control may be disabled or removed while an async action is running.
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) close();
    }
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [close]);

  useEffect(() => {
    void loadJournal();
  }, []);

  useEffect(() => {
    void loadUsage();
    return () => usageRequest.current?.abort();
  }, [usageDays]);

  async function loadJournal() {
    setJournalLoading(true);
    setJournalError("");
    try {
      const [statusResponse, recentResponse] = await Promise.all([
        fetch("/api/journal/status"),
        fetch("/api/journal/recent?limit=20"),
      ]);
      if (!statusResponse.ok) throw new Error(await readError(statusResponse));
      if (!recentResponse.ok) throw new Error(await readError(recentResponse));
      const [nextStatus, recent] = await Promise.all([
        statusResponse.json(),
        recentResponse.json(),
      ]);
      setJournalStatus(nextStatus);
      setJournalEntries(recent.entries || []);
    } catch (caught) {
      setJournalError(
        caught instanceof Error ? caught.message : "Unable to load local history.",
      );
    } finally {
      setJournalLoading(false);
    }
  }

  async function clearJournal() {
    if (
      !window.confirm(
        "Delete all local Open Studio history files? This cannot be undone.",
      )
    ) {
      return;
    }
    setJournalLoading(true);
    setJournalError("");
    try {
      const response = await fetch("/api/journal", { method: "DELETE" });
      if (!response.ok) throw new Error(await readError(response));
      setToast("Local history cleared.");
      await loadJournal();
    } catch (caught) {
      setJournalError(
        caught instanceof Error ? caught.message : "Unable to clear local history.",
      );
      setJournalLoading(false);
    }
  }

  async function loadUsage() {
    usageRequest.current?.abort();
    const controller = new AbortController();
    usageRequest.current = controller;
    setUsageLoading(true);
    setUsageError("");
    try {
      const response = await fetch(`/api/usage?days=${usageDays}`, { signal: controller.signal });
      if (!response.ok) throw new Error(await readError(response));
      const data = await response.json();
      if (!controller.signal.aborted) setUsage(data);
    } catch (caught) {
      if (controller.signal.aborted) return;
      setUsage(null);
      setUsageError(
        caught instanceof Error
          ? caught.message
          : "Unable to load local usage.",
      );
    } finally {
      if (!controller.signal.aborted) setUsageLoading(false);
    }
  }

  async function clearUsage() {
    if (
      !window.confirm(
        "Delete the local usage ledger? This does not delete your journal.",
      )
    ) {
      return;
    }
    setUsageLoading(true);
    setUsageError("");
    try {
      const response = await fetch("/api/usage", { method: "DELETE" });
      if (!response.ok) throw new Error(await readError(response));
      setToast("Local usage history cleared.");
      await loadUsage();
    } catch (caught) {
      setUsageError(
        caught instanceof Error
          ? caught.message
          : "Unable to clear local usage.",
      );
      setUsageLoading(false);
    }
  }

  async function saveKey(event: FormEvent) {
    event.preventDefault();
    if (testing || !apiKey.trim()) return;
    setTesting(true);
    setError("");
    try {
      const response = await sessionRequest("/api/settings/key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      if (!response.ok) throw new Error(await readError(response));
      setStatus(await response.json());
      setApiKey("");
      setToast("API key tested and activated.");
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "The API key is invalid.",
      );
    } finally {
      setTesting(false);
    }
  }

  async function removeKey() {
    setTesting(true);
    setError("");
    try {
      const response = await sessionRequest("/api/settings/key", { method: "DELETE" });
      if (!response.ok) throw new Error(await readError(response));
      setStatus(await response.json());
      setApiKey("");
      panel.current?.querySelector("input")?.focus();
      setToast("Session API key removed.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to remove the session key.");
    } finally {
      setTesting(false);
    }
  }

  const usageMaximum = Math.max(
    Number.EPSILON,
    ...(usage?.daily.map((day) =>
      day.categories.reduce(
        (total, category) =>
          total +
          (usageMetric === "cost"
            ? category.estimatedCostUsd
            : category.tokens),
        0,
      ),
    ) || [0]),
  );

  return (
    <>
      <motion.button
        className="settings-backdrop"
        onClick={close}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        aria-label="Close settings"
        tabIndex={-1}
      />
      <motion.aside
        className="settings-panel"
        role="dialog"
        aria-label="Settings"
        aria-modal="true"
        ref={panel}
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const controls = event.currentTarget.querySelectorAll<HTMLElement>(
            'a[href], button:enabled, input:enabled, textarea:enabled, select:enabled',
          );
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (event.shiftKey && first === document.activeElement) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && last === document.activeElement) {
            event.preventDefault();
            first.focus();
          }
        }}
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        exit={{ x: "100%" }}
        transition={{ type: "spring", stiffness: 360, damping: 36 }}
      >
        <div className="settings-header">
          <div>
            <span className="eyebrow">CONFIGURATION</span>
            <h2>Settings</h2>
          </div>
          <button className="icon-button" onClick={close} aria-label="Close">
            <X size={19} />
          </button>
        </div>

        <div className="settings-scroll">
          <section className="settings-section">
            <div className="section-title">
              <KeyRound size={18} />
              <div>
                <h3>OpenAI API key</h3>
                <p>Stored only in the local server's memory.</p>
              </div>
            </div>
            <div
              className={`key-status ${status.configured ? "configured" : ""}`}
            >
              <span className="status-dot connected" />
              <div>
                <strong>
                  {status.configured ? "Connection active" : "Not configured"}
                </strong>
                <small>
                  {status.source === "environment"
                    ? "Key loaded from OPENAI_API_KEY"
                    : status.source === "session"
                      ? "Key active for up to 12 hours or until restart"
                      : "Add a key to use the tools"}
                </small>
              </div>
            </div>

            <form onSubmit={saveKey}>
              <label className="field">
                <span>New key</span>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder="sk-proj-…"
                  autoComplete="off"
                />
              </label>
              {error && <div className="inline-error">{error}</div>}
              <div className="settings-buttons">
                <button
                  className="primary-button"
                  type="submit"
                  disabled={!apiKey.trim() || testing}
                >
                  {testing ? (
                    <LoaderCircle className="spin" size={17} />
                  ) : (
                    <Check size={17} />
                  )}
                  Test and activate
                </button>
                {status.source === "session" && (
                  <button
                    className="danger-button"
                    type="button"
                    disabled={testing}
                    onClick={removeKey}
                  >
                    Remove
                  </button>
                )}
              </div>
            </form>
            <a
              className="external-link"
              href="https://platform.openai.com/api-keys"
              target="_blank"
              rel="noreferrer"
            >
              Create or manage my OpenAI keys
              <ArrowUp size={14} />
            </a>
          </section>

          <section className="settings-section">
            <div className="section-title">
              <Sparkles size={18} />
              <div>
                <h3>Conversation model</h3>
                <p>Used for chat and voice responses.</p>
              </div>
            </div>
            <label className="field">
              <span>Model ID</span>
              <input
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder="gpt-5.5"
              />
            </label>
            <label className="field">
              <span>Chat instructions</span>
              <textarea
                rows={5}
                value={instructions}
                onChange={(event) => setInstructions(event.target.value)}
              />
            </label>
          </section>

          <section className="settings-section">
            <div className="section-title">
              <Volume2 size={18} />
              <div>
                <h3>Assistant voice</h3>
                <p>The voice is synthetic and AI-generated.</p>
              </div>
            </div>
            <div className="voice-options">
              {voices.map((item) => (
                <button
                  key={item}
                  className={voice === item ? "active" : ""}
                  onClick={() => setVoice(item)}
                >
                  <span>{item}</span>
                  {voice === item && <Check size={15} />}
                </button>
              ))}
            </div>
          </section>

          <section className="settings-section usage-section">
            <div className="section-title">
              <BarChart3 size={18} />
              <div>
                <h3>Usage</h3>
                <p>
                  Local request, token, and estimated API cost tracking.
                </p>
              </div>
            </div>

            <div className="usage-controls">
              <label>
                <span>Period</span>
                <select
                  value={usageDays}
                  disabled={usageLoading}
                  onChange={(event) =>
                    setUsageDays(Number(event.target.value))
                  }
                >
                  <option value={7}>7 days</option>
                  <option value={30}>30 days</option>
                  <option value={90}>90 days</option>
                  <option value={365}>1 year</option>
                </select>
              </label>
              <div
                className="usage-metric-toggle"
                aria-label="Histogram metric"
              >
                <button
                  type="button"
                  className={usageMetric === "cost" ? "active" : ""}
                  onClick={() => setUsageMetric("cost")}
                >
                  Cost
                </button>
                <button
                  type="button"
                  className={usageMetric === "tokens" ? "active" : ""}
                  onClick={() => setUsageMetric("tokens")}
                >
                  Tokens
                </button>
              </div>
            </div>

            {usageLoading && usage?.days !== usageDays ? (
              <div className="usage-empty">Loading local usage…</div>
            ) : usage ? (
              <>
                {(usage.invalidLines > 0 || usage.failedWrites > 0) && (
                  <div className="inline-error" role="status">
                    Some usage is missing. {usage.invalidLines} invalid ledger lines skipped,{" "}
                    {usage.failedWrites} writes failed since startup. Check local disk space
                    and permissions before making more requests.
                  </div>
                )}
                <div className="usage-summary">
                  <div>
                    <strong>
                      {formatUsd(usage.totals.estimatedCostUsd)}
                    </strong>
                    <span>estimated cost</span>
                  </div>
                  <div>
                    <strong>{formatTokens(usage.totals.inputTokens)}</strong>
                    <span>input tokens</span>
                  </div>
                  <div>
                    <strong>{formatTokens(usage.totals.outputTokens)}</strong>
                    <span>output tokens</span>
                  </div>
                </div>

                <div className="usage-histogram">
                  <div className="usage-chart-heading">
                    <span>
                      {usageMetric === "cost"
                        ? "ESTIMATED COST BY DAY"
                        : "TOKENS BY DAY"}
                    </span>
                    <small>{usage.totals.requests} requests</small>
                  </div>
                  <div
                    className={`usage-chart ${
                      usage.days > 30 ? "scrollable" : ""
                    }`}
                    aria-label={`${usageMetric} histogram for the last ${usage.days} days`}
                  >
                    {usage.daily.map((day, index) => {
                      const labelEvery = Math.max(
                        1,
                        Math.ceil(usage.days / 7),
                      );
                      const dayValue = day.categories.reduce(
                        (total, category) =>
                          total +
                          (usageMetric === "cost"
                            ? category.estimatedCostUsd
                            : category.tokens),
                        0,
                      );
                      const tooltip = `${new Intl.DateTimeFormat("en-US", {
                        dateStyle: "medium",
                      }).format(new Date(`${day.date}T12:00:00`))}: ${
                        usageMetric === "cost"
                          ? formatUsd(dayValue)
                          : `${formatTokens(dayValue)} tokens`
                      }`;

                      return (
                        <div
                          className="usage-day"
                          key={day.date}
                          title={tooltip}
                        >
                          <div className="usage-bar">
                            {day.categories.map((category) => {
                              const value =
                                usageMetric === "cost"
                                  ? category.estimatedCostUsd
                                  : category.tokens;
                              return (
                                <span
                                  key={category.category}
                                  style={{
                                    height: `${(value / usageMaximum) * 100}%`,
                                    backgroundColor: category.color,
                                  }}
                                />
                              );
                            })}
                          </div>
                          <small>
                            {index % labelEvery === 0 ||
                            index === usage.daily.length - 1
                              ? new Intl.DateTimeFormat("en-US", {
                                  month: "short",
                                  day: "numeric",
                                }).format(
                                  new Date(`${day.date}T12:00:00`),
                                )
                              : ""}
                          </small>
                        </div>
                      );
                    })}
                  </div>
                  <div className="usage-legend">
                    {usage.categories.map((category) => (
                      <span key={category.category}>
                        <i
                          style={{ backgroundColor: category.color }}
                        />
                        {usageCategoryLabel(category.category)}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="usage-breakdown">
                  {usage.categories.map((category) => (
                    <article key={category.category}>
                      <i style={{ backgroundColor: category.color }} />
                      <div>
                        <strong>
                          {usageCategoryLabel(category.category)}
                        </strong>
                        <small>{category.requests} requests</small>
                      </div>
                      <div>
                        <strong>
                          {formatTokens(
                            category.inputTokens + category.outputTokens,
                          )}
                        </strong>
                        <small>tokens</small>
                      </div>
                      <div>
                        <strong>
                          {formatUsd(category.estimatedCostUsd)}
                        </strong>
                        <small>estimated</small>
                      </div>
                    </article>
                  ))}
                </div>

                <div className="usage-location">
                  <span>LOCAL LEDGER</span>
                  <code title={usage.filePath}>{usage.filePath}</code>
                  <small>
                    Price snapshot: {usage.pricingSnapshot}.{" "}
                    {usage.totals.partialCostRequests > 0
                      ? `${usage.totals.partialCostRequests} voice request cost${
                          usage.totals.partialCostRequests === 1 ? " is" : "s are"
                        } partial because speech synthesis usage is not returned. `
                      : ""}
                    {usage.totals.unpricedRequests > 0
                      ? `${usage.totals.unpricedRequests} request${
                          usage.totals.unpricedRequests === 1 ? " lacks" : "s lack"
                        } a local price or complete token counts.`
                      : "Estimates use the token usage returned by the API."}
                  </small>
                </div>
              </>
            ) : (
              <div className="usage-empty">No local usage is available.</div>
            )}

            <div className="usage-actions">
              <button
                className="quiet-button"
                type="button"
                onClick={() => void loadUsage()}
                disabled={usageLoading}
              >
                <RefreshCw
                  className={usageLoading ? "spin" : ""}
                  size={15}
                />
                Refresh
              </button>
              <a
                className="quiet-button"
                href="/api/usage/export"
                download
              >
                <ArrowDownToLine size={15} />
                Download ledger
              </a>
              <button
                className="danger-button usage-clear"
                type="button"
                onClick={() => void clearUsage()}
                disabled={usageLoading}
              >
                <Trash2 size={15} />
                Clear
              </button>
            </div>
            {usageError && <div className="inline-error">{usageError}</div>}
          </section>

          <section className="settings-section journal-section">
            <div className="section-title">
              <History size={18} />
              <div>
                <h3>Local journal</h3>
                <p>
                  Persistent JSONL history for conversations, voice, images,
                  requests, and errors.
                </p>
              </div>
            </div>

            {journalStatus && (
              <div className="journal-summary">
                <div>
                  <strong>{journalStatus.eventCount}</strong>
                  <span>events</span>
                </div>
                <div>
                  <strong>{journalStatus.files.length}</strong>
                  <span>files</span>
                </div>
                <div>
                  <strong>{formatBytes(journalStatus.totalBytes)}</strong>
                  <span>stored</span>
                </div>
              </div>
            )}

            {journalStatus && (
              <div className="journal-location">
                <span>Local folder</span>
                <code title={journalStatus.directory}>
                  {journalStatus.directory}
                </code>
                <small>
                  {journalStatus.contentLogging
                    ? "Prompts and responses are included. Review files before sharing."
                    : "New entries contain operational metadata only."}
                </small>
              </div>
            )}

            <div className="journal-actions">
              <button
                className="quiet-button"
                type="button"
                onClick={() => void loadJournal()}
                disabled={journalLoading}
              >
                <RefreshCw
                  className={journalLoading ? "spin" : ""}
                  size={15}
                />
                Refresh
              </button>
              <a
                className="quiet-button"
                href="/api/journal/export"
                download
              >
                <ArrowDownToLine size={15} />
                Download history
              </a>
              <button
                className="danger-button journal-clear"
                type="button"
                onClick={() => void clearJournal()}
                disabled={journalLoading}
              >
                <Trash2 size={15} />
                Clear
              </button>
            </div>

            {journalError && <div className="inline-error">{journalError}</div>}

            {journalStatus && journalStatus.files.length > 0 && (
              <div className="journal-files">
                <span className="journal-label">LOG FILES</span>
                {journalStatus.files.slice(0, 5).map((file) => (
                  <a
                    key={file.name}
                    href={`/api/journal/files/${encodeURIComponent(file.name)}`}
                    download
                  >
                    <FileText size={14} />
                    <span>
                      <strong>{file.name}</strong>
                      <small>
                        {formatBytes(file.size)} ·{" "}
                        {formatJournalTime(file.modifiedAt)}
                      </small>
                    </span>
                    <ArrowDownToLine size={13} />
                  </a>
                ))}
              </div>
            )}

            <div className="journal-recent">
              <div className="journal-recent-heading">
                <span className="journal-label">RECENT EVENTS</span>
                <small>
                  {journalStatus
                    ? `Last: ${formatJournalTime(journalStatus.lastEventAt)}`
                    : ""}
                </small>
              </div>
              {journalLoading && journalEntries.length === 0 ? (
                <div className="journal-empty">Loading local history…</div>
              ) : journalEntries.length === 0 ? (
                <div className="journal-empty">No journal events yet.</div>
              ) : (
                journalEntries.map((entry) => (
                  <article
                    key={entry.id}
                    className={`journal-event ${entry.level}`}
                  >
                    <span className="journal-event-dot" />
                    <div>
                      <strong>{entry.summary}</strong>
                      <small>
                        {entry.category}.{entry.action} ·{" "}
                        {formatJournalTime(entry.timestamp)}
                      </small>
                    </div>
                  </article>
                ))
              )}
            </div>
          </section>
        </div>
      </motion.aside>
    </>
  );
}

export default App;
