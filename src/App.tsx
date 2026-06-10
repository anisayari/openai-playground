import {
  ArrowDownToLine,
  ArrowUp,
  Brush,
  Check,
  ChevronDown,
  CircleStop,
  Image as ImageIcon,
  KeyRound,
  LoaderCircle,
  Menu,
  MessageSquareText,
  Mic,
  PanelLeftClose,
  Play,
  Plus,
  RotateCcw,
  Send,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  WandSparkles,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import ImageEditor, { type ImageEditorHandle } from "./ImageEditor";

type Mode = "chat" | "voice" | "image";
type Message = { id: string; role: "user" | "assistant"; content: string };
type VoiceTurn = { id: string; transcript: string; answer: string; audio: string };
type ApiStatus = {
  configured: boolean;
  source: "session" | "environment" | "none";
};

const modeItems = [
  { id: "chat" as const, label: "Chat", icon: MessageSquareText },
  { id: "voice" as const, label: "Parler", icon: Mic },
  { id: "image" as const, label: "Images", icon: ImageIcon },
];

const starterPrompts = [
  "Explique-moi un sujet complexe simplement",
  "Aide-moi à structurer une idée de produit",
  "Écris un message professionnel et naturel",
];

const voices = ["marin", "cedar", "coral", "alloy", "nova", "onyx"];

const imageSizeOptions = [
  { value: "auto", label: "Automatique" },
  { value: "1024x1024", label: "1024 × 1024 · Carré" },
  { value: "1536x1024", label: "1536 × 1024 · Paysage 3:2" },
  { value: "1024x1536", label: "1024 × 1536 · Portrait 2:3" },
  { value: "1536x864", label: "1536 × 864 · Écran 16:9" },
  { value: "864x1536", label: "864 × 1536 · Vertical 9:16" },
  { value: "2048x2048", label: "2048 × 2048 · Carré 2K" },
  { value: "2048x1152", label: "2048 × 1152 · Paysage 2K" },
  { value: "1152x2048", label: "1152 × 2048 · Portrait 2K" },
  { value: "2560x1440", label: "2560 × 1440 · QHD" },
  { value: "1440x2560", label: "1440 × 2560 · QHD vertical" },
  { value: "3840x2160", label: "3840 × 2160 · 4K paysage" },
  { value: "2160x3840", label: "2160 × 3840 · 4K portrait" },
  { value: "custom", label: "Dimensions personnalisées…" },
];

function validateImageSize(size: string) {
  if (size === "auto") return "";
  const match = /^(\d+)x(\d+)$/.exec(size);
  if (!match) return "Utilisez le format largeur × hauteur.";
  const width = Number(match[1]);
  const height = Number(match[2]);
  const pixels = width * height;
  const ratio = Math.max(width, height) / Math.min(width, height);

  if (width % 16 !== 0 || height % 16 !== 0) {
    return "La largeur et la hauteur doivent être des multiples de 16.";
  }
  if (Math.max(width, height) > 3840) {
    return "Chaque côté doit mesurer au maximum 3840 px.";
  }
  if (ratio > 3) return "Le ratio maximal est de 3:1.";
  if (pixels < 655_360 || pixels > 8_294_400) {
    return "La surface doit contenir entre 655 360 et 8 294 400 pixels.";
  }
  return "";
}

function imageSizeLabel(size: string) {
  if (size === "auto") return "Format auto";
  const preset = imageSizeOptions.find((option) => option.value === size);
  return preset?.label.split(" · ")[1] || size.replace("x", " × ");
}

async function readError(response: Response) {
  try {
    const body = await response.json();
    return body.error || "La requête a échoué.";
  } catch {
    return `La requête a échoué (${response.status}).`;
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

function App() {
  const [mode, setMode] = useState<Mode>("chat");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [status, setStatus] = useState<ApiStatus>({
    configured: false,
    source: "none",
  });
  const [toast, setToast] = useState("");

  const [model, setModel] = useState(
    () => localStorage.getItem("open-studio-model") || "gpt-5.5",
  );
  const [instructions, setInstructions] = useState(
    () =>
      localStorage.getItem("open-studio-instructions") ||
      "Tu es un assistant utile, précis et naturel. Réponds dans la langue de l'utilisateur.",
  );
  const [voice, setVoice] = useState(
    () => localStorage.getItem("open-studio-voice") || "marin",
  );

  useEffect(() => {
    fetch("/api/settings/status")
      .then((response) => response.json())
      .then(setStatus)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    localStorage.setItem("open-studio-model", model);
    localStorage.setItem("open-studio-instructions", instructions);
    localStorage.setItem("open-studio-voice", voice);
  }, [model, instructions, voice]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  function requireKey() {
    if (status.configured) return true;
    setSettingsOpen(true);
    setToast("Ajoutez d’abord votre clé API OpenAI.");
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
            <span>Playground local</span>
          </div>
          <button
            className="icon-button sidebar-toggle"
            onClick={() => setSidebarOpen(false)}
            aria-label="Réduire le menu"
          >
            <PanelLeftClose size={18} />
          </button>
        </div>

        <nav className="mode-nav" aria-label="Outils">
          <span className="nav-label">OUTILS</span>
          {modeItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`nav-item ${mode === item.id ? "active" : ""}`}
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
              {status.configured ? "API connectée" : "Clé API requise"}
            </strong>
            <small>
              {status.source === "environment"
                ? "Variable d’environnement"
                : status.configured
                  ? "Session locale active"
                  : "Ouvrir les réglages"}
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
            aria-label="Ouvrir le menu"
          >
            <Menu size={19} />
          </button>
          <div className="page-identity">
            <span>
              {mode === "chat"
                ? "Conversation"
                : mode === "voice"
                  ? "Conversation vocale"
                  : "Studio image"}
            </span>
            <small>
              {mode === "image" ? "GPT Image 2" : model}
            </small>
          </div>
          <div className="topbar-actions">
            <div className="model-badge">
              <span className="live-dot" />
              {status.configured ? "Prêt" : "Non configuré"}
            </div>
            <button
              className="icon-button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Réglages"
            >
              <SlidersHorizontal size={18} />
            </button>
          </div>
        </header>

        <AnimatePresence mode="wait">
          <motion.div
            key={mode}
            className="workspace"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}
          >
            {mode === "chat" && (
              <ChatWorkspace
                model={model}
                instructions={instructions}
                requireKey={requireKey}
              />
            )}
            {mode === "voice" && (
              <VoiceWorkspace
                model={model}
                voice={voice}
                requireKey={requireKey}
              />
            )}
            {mode === "image" && (
              <ImageWorkspace requireKey={requireKey} setToast={setToast} />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      <nav className="mobile-nav">
        {modeItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              className={mode === item.id ? "active" : ""}
              onClick={() => setMode(item.id)}
            >
              <Icon size={19} />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button onClick={() => setSettingsOpen(true)}>
          <Settings size={19} />
          <span>Réglages</span>
        </button>
      </nav>

      <AnimatePresence>
        {settingsOpen && (
          <SettingsPanel
            status={status}
            setStatus={setStatus}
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
  model,
  instructions,
  requireKey,
}: {
  model: string;
  instructions: string;
  requireKey: () => boolean;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [previousResponseId, setPreviousResponseId] = useState("");
  const messagesEnd = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    messagesEnd.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function sendMessage(value = input) {
    const content = value.trim();
    if (!content || loading || !requireKey()) return;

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
      const response = await fetch("/api/chat", {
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
      if (!response.body) throw new Error("Le flux de réponse est indisponible.");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line);
          if (event.type === "delta") {
            setMessages((current) =>
              current.map((message) =>
                message.id === assistantId
                  ? { ...message, content: message.content + event.text }
                  : message,
              ),
            );
          }
          if (event.type === "done") setPreviousResponseId(event.responseId);
          if (event.type === "error") throw new Error(event.error);
        }
      }
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : "Le chat a échoué.";
      setError(message);
      setMessages((current) =>
        current.filter((item) => item.id !== assistantId),
      );
    } finally {
      setLoading(false);
      inputRef.current?.focus();
    }
  }

  function resetChat() {
    setMessages([]);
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
            <h1>Que voulez-vous explorer&nbsp;?</h1>
            <p>
              Écrivez une question, construisez une idée ou demandez une
              analyse. La conversation garde son contexte.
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
              <button className="quiet-button" onClick={resetChat}>
                <Plus size={15} />
                Nouvelle conversation
              </button>
            </div>
            {messages.map((message) => (
              <article
                key={message.id}
                className={`message ${message.role}`}
              >
                <div className="message-author">
                  {message.role === "user" ? "Vous" : "Open Studio"}
                </div>
                <div className="message-content">
                  {message.role === "assistant" ? (
                    message.content ? (
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {message.content}
                      </ReactMarkdown>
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
        {error && <div className="inline-error">{error}</div>}
        <div className="composer">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                sendMessage();
              }
            }}
            placeholder="Envoyez un message…"
            rows={1}
          />
          <div className="composer-footer">
            <span>Entrée pour envoyer · Maj + Entrée pour une ligne</span>
            <button
              className="send-button"
              onClick={() => sendMessage()}
              disabled={!input.trim() || loading}
              aria-label="Envoyer"
            >
              {loading ? (
                <LoaderCircle className="spin" size={18} />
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
}: {
  model: string;
  voice: string;
  requireKey: () => boolean;
}) {
  const [recording, setRecording] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [turns, setTurns] = useState<VoiceTurn[]>([]);
  const [error, setError] = useState("");
  const [previousResponseId, setPreviousResponseId] = useState("");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  async function startRecording() {
    if (processing || !requireKey()) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferred = "audio/webm;codecs=opus";
      const mimeType = MediaRecorder.isTypeSupported(preferred)
        ? preferred
        : "audio/webm";
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeType });
        stream.getTracks().forEach((track) => track.stop());
        sendVoice(blob);
      };
      recorder.start();
      recorderRef.current = recorder;
      setRecording(true);
      setError("");
    } catch {
      setError("Le microphone est inaccessible. Autorisez-le dans le navigateur.");
    }
  }

  function stopRecording() {
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.stop();
    }
    setRecording(false);
  }

  async function sendVoice(blob: Blob) {
    setProcessing(true);
    try {
      const form = new FormData();
      form.append("audio", blob, "recording.webm");
      form.append("model", model);
      form.append("voice", voice);
      if (previousResponseId) {
        form.append("previousResponseId", previousResponseId);
      }
      const response = await fetch("/api/voice", { method: "POST", body: form });
      if (!response.ok) throw new Error(await readError(response));
      const result = await response.json();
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
      const audio = new Audio(audioUrl);
      await audio.play().catch(() => undefined);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "La conversation a échoué.",
      );
    } finally {
      setProcessing(false);
    }
  }

  useEffect(
    () => () => streamRef.current?.getTracks().forEach((track) => track.stop()),
    [],
  );

  return (
    <section className="voice-workspace">
      <div className="voice-stage">
        <div className="voice-heading">
          <span className="eyebrow">MODE VOCAL</span>
          <h1>
            {recording
              ? "Je vous écoute"
              : processing
                ? "Je prépare la réponse"
                : "Appuyez, puis parlez"}
          </h1>
          <p>
            Votre voix est transcrite, comprise puis lue avec une voix générée
            par IA.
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
            disabled={processing}
            aria-label={recording ? "Arrêter l'enregistrement" : "Parler"}
          >
            {processing ? (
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
            ? "Appuyez pour terminer"
            : processing
              ? "Transcription · Réponse · Synthèse"
              : `Voix ${voice}`}
        </span>
        {error && <div className="inline-error voice-error">{error}</div>}
      </div>

      <aside className="voice-history">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">TRANSCRIPTION</span>
            <h2>Échange en cours</h2>
          </div>
          {turns.length > 0 && (
            <button
              className="icon-button"
              onClick={() => {
                setTurns([]);
                setPreviousResponseId("");
              }}
              aria-label="Effacer"
            >
              <Trash2 size={17} />
            </button>
          )}
        </div>
        {turns.length === 0 ? (
          <div className="history-empty">
            <Volume2 size={22} />
            <p>Les transcriptions et réponses apparaîtront ici.</p>
          </div>
        ) : (
          <div className="voice-turns">
            {turns.map((turn) => (
              <article key={turn.id} className="voice-turn">
                <div>
                  <span>Vous</span>
                  <p>{turn.transcript}</p>
                </div>
                <div>
                  <span>Open Studio</span>
                  <p>{turn.answer}</p>
                  <button
                    className="audio-replay"
                    onClick={() => new Audio(turn.audio).play()}
                  >
                    <Play size={14} fill="currentColor" />
                    Réécouter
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
  setToast,
}: {
  requireKey: () => boolean;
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
  const fileInput = useRef<HTMLInputElement>(null);
  const editorRef = useRef<ImageEditorHandle>(null);

  const size =
    sizePreset === "custom"
      ? `${customWidth}x${customHeight}`
      : sizePreset;
  const sizeError = validateImageSize(size);
  const downloadExtension = resultFormat === "jpeg" ? "jpg" : resultFormat;

  function chooseFile(file?: File) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Choisissez un fichier image.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setSource(String(reader.result));
      setSourceFile(file);
      setResult("");
      setTab("edit");
      setError("");
    };
    reader.readAsDataURL(file);
  }

  async function generateImage() {
    if (!prompt.trim() || loading || !requireKey()) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/images/generate", {
        method: "POST",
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
      const image = `data:${data.mimeType};base64,${data.image}`;
      const generatedExtension = outputFormat === "jpeg" ? "jpg" : outputFormat;
      setResult(image);
      setResultFormat(outputFormat);
      setSource(image);
      setSourceFile(
        await dataUrlToFile(image, `generation.${generatedExtension}`),
      );
      setToast("Image générée. Vous pouvez maintenant la modifier.");
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "La génération a échoué.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function editImage() {
    if (!source || !prompt.trim() || loading || !requireKey()) return;
    setLoading(true);
    setError("");
    try {
      const imageFile =
        sourceFile || (await dataUrlToFile(source, "source-image.png"));
      const mask = await editorRef.current?.getMaskBlob();
      const form = new FormData();
      form.append("image", imageFile);
      if (mask) form.append("mask", mask, "mask.png");
      form.append("prompt", prompt);
      form.append("quality", quality);
      form.append("size", size);
      form.append("model", "gpt-image-2");
      form.append("outputFormat", outputFormat);
      form.append("outputCompression", String(outputCompression));
      form.append("background", background);

      const response = await fetch("/api/images/edit", {
        method: "POST",
        body: form,
      });
      if (!response.ok) throw new Error(await readError(response));
      const data = await response.json();
      const image = `data:${data.mimeType};base64,${data.image}`;
      setResult(image);
      setResultFormat(outputFormat);
      setToast("Modification terminée.");
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "La modification a échoué.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function useResultAsSource() {
    if (!result) return;
    setSource(result);
    setSourceFile(
      await dataUrlToFile(result, `edited-image.${downloadExtension}`),
    );
    setResult("");
    editorRef.current?.clearMask();
    setToast("Le résultat devient la nouvelle image source.");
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
              Générer
            </button>
            <button
              className={tab === "edit" ? "active" : ""}
              onClick={() => setTab("edit")}
            >
              <Brush size={16} />
              Modifier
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
          {tab === "edit" && source ? (
            <div className={`editor-layout ${result ? "with-result" : ""}`}>
              <div className="editor-pane">
                <span className="image-caption">SOURCE + MASQUE</span>
                <ImageEditor
                  ref={editorRef}
                  source={source}
                  brushSize={brushSize}
                />
              </div>
              {result && (
                <motion.div
                  className="editor-pane result-pane"
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                >
                  <span className="image-caption">RÉSULTAT</span>
                  <img src={result} alt="Résultat de la modification" />
                </motion.div>
              )}
            </div>
          ) : result ? (
            <motion.div
              className="generated-result"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
            >
              <img src={result} alt="Image générée" />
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
                  ? "Décrivez une image à créer"
                  : "Déposez une image à modifier"}
              </h2>
              <p>
                {tab === "generate"
                  ? "Le résultat apparaîtra ici et pourra être édité ensuite."
                  : "PNG, JPEG ou WebP. Vous pourrez peindre la zone à changer."}
              </p>
              {tab === "edit" && <span>Choisir une image</span>}
            </button>
          )}
        </div>

        <input
          ref={fileInput}
          className="hidden-input"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(event) => chooseFile(event.target.files?.[0])}
        />

        {(source || result) && (
          <div className="image-action-bar">
            <button
              className="quiet-button"
              onClick={() => fileInput.current?.click()}
            >
              <Upload size={15} />
              Importer
            </button>
            {tab === "edit" && source && (
              <>
                <label className="brush-control">
                  <Brush size={15} />
                  <input
                    type="range"
                    min="2"
                    max="18"
                    value={brushSize}
                    onChange={(event) => setBrushSize(Number(event.target.value))}
                  />
                </label>
                <button
                  className="quiet-button"
                  onClick={() => editorRef.current?.clearMask()}
                >
                  <RotateCcw size={15} />
                  Effacer le masque
                </button>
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
                  Télécharger
                </a>
                {tab === "edit" && (
                  <button className="quiet-button" onClick={useResultAsSource}>
                    <Check size={15} />
                    Continuer sur ce résultat
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>

      <aside className="image-controls">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">
              {tab === "generate" ? "CRÉATION" : "ÉDITION"}
            </span>
            <h2>
              {tab === "generate" ? "Nouvelle image" : "Modifier l’image"}
            </h2>
          </div>
        </div>

        <label className="field">
          <span>
            {tab === "generate"
              ? "Décrivez votre image"
              : "Que faut-il changer ?"}
          </span>
          <textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            rows={7}
            placeholder={
              tab === "generate"
                ? "Une photographie éditoriale minimaliste d’une architecture futuriste au lever du jour…"
                : "Remplacer le ciel par une fin de journée dorée, conserver le reste identique…"
            }
          />
          <small>
            Soyez précis sur le sujet, le style, la lumière et ce qui doit rester
            inchangé.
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
                <span>Largeur</span>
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
                <span>Hauteur</span>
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
                "Multiples de 16 · ratio maximal 3:1 · 8,29 Mpx maximum"}
            </small>
          </div>
        )}

        <div className="control-grid">
          <label className="field">
            <span>Qualité</span>
            <select
              value={quality}
              onChange={(event) => setQuality(event.target.value)}
            >
              <option value="auto">Auto · recommandée</option>
              <option value="low">Low · rapide</option>
              <option value="medium">Medium · équilibrée</option>
              <option value="high">High · maximale</option>
            </select>
            <ChevronDown className="select-icon" size={16} />
          </label>
          <label className="field">
            <span>Fichier</span>
            <select
              value={outputFormat}
              onChange={(event) => setOutputFormat(event.target.value)}
            >
              <option value="png">PNG · sans perte</option>
              <option value="jpeg">JPEG · rapide</option>
              <option value="webp">WebP · compact</option>
            </select>
            <ChevronDown className="select-icon" size={16} />
          </label>
        </div>

        <div className="control-grid">
          <label className="field">
            <span>Fond</span>
            <select
              value={background}
              onChange={(event) => setBackground(event.target.value)}
            >
              <option value="auto">Automatique</option>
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
                ? "Disponible pour JPEG et WebP"
                : "0 à 100 selon le niveau souhaité"}
            </small>
          </div>
        </div>

        {tab === "edit" && !source && (
          <button
            className="secondary-button full-width"
            onClick={() => fileInput.current?.click()}
          >
            <Upload size={17} />
            Choisir l’image source
          </button>
        )}

        {error && <div className="inline-error">{error}</div>}

        <button
          className="primary-button full-width"
          disabled={
            loading ||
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
            ? "Création en cours…"
            : tab === "generate"
              ? "Générer l’image"
              : "Appliquer la modification"}
        </button>

        <p className="cost-note">
          GPT Image 2 prend en charge les dimensions personnalisées jusqu’à
          3840 px. Les sorties supérieures à 2560 × 1440 sont expérimentales et
          les grandes images en qualité high peuvent coûter davantage.
        </p>
      </aside>
    </section>
  );
}

function SettingsPanel({
  status,
  setStatus,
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

  async function saveKey(event: FormEvent) {
    event.preventDefault();
    if (!apiKey.trim()) return;
    setTesting(true);
    setError("");
    try {
      const response = await fetch("/api/settings/key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      if (!response.ok) throw new Error(await readError(response));
      setStatus({ configured: true, source: "session" });
      setApiKey("");
      setToast("Clé API testée et activée.");
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "La clé n’est pas valide.",
      );
    } finally {
      setTesting(false);
    }
  }

  async function removeKey() {
    await fetch("/api/settings/key", { method: "DELETE" });
    const response = await fetch("/api/settings/status");
    setStatus(await response.json());
    setToast("Clé de session supprimée.");
  }

  return (
    <>
      <motion.button
        className="settings-backdrop"
        onClick={close}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        aria-label="Fermer les réglages"
      />
      <motion.aside
        className="settings-panel"
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        exit={{ x: "100%" }}
        transition={{ type: "spring", stiffness: 360, damping: 36 }}
      >
        <div className="settings-header">
          <div>
            <span className="eyebrow">CONFIGURATION</span>
            <h2>Réglages</h2>
          </div>
          <button className="icon-button" onClick={close} aria-label="Fermer">
            <X size={19} />
          </button>
        </div>

        <div className="settings-scroll">
          <section className="settings-section">
            <div className="section-title">
              <KeyRound size={18} />
              <div>
                <h3>Clé API OpenAI</h3>
                <p>Conservée en mémoire sur le serveur local uniquement.</p>
              </div>
            </div>
            <div
              className={`key-status ${status.configured ? "configured" : ""}`}
            >
              <span className="status-dot connected" />
              <div>
                <strong>
                  {status.configured ? "Connexion active" : "Non configurée"}
                </strong>
                <small>
                  {status.source === "environment"
                    ? "Clé chargée depuis OPENAI_API_KEY"
                    : status.source === "session"
                      ? "Clé active jusqu’au redémarrage du serveur"
                      : "Ajoutez une clé pour utiliser les outils"}
                </small>
              </div>
            </div>

            <form onSubmit={saveKey}>
              <label className="field">
                <span>Nouvelle clé</span>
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
                  Tester et activer
                </button>
                {status.source === "session" && (
                  <button
                    className="danger-button"
                    type="button"
                    onClick={removeKey}
                  >
                    Retirer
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
              Créer ou gérer mes clés sur OpenAI
              <ArrowUp size={14} />
            </a>
          </section>

          <section className="settings-section">
            <div className="section-title">
              <Sparkles size={18} />
              <div>
                <h3>Modèle de conversation</h3>
                <p>Utilisé par le chat et les réponses vocales.</p>
              </div>
            </div>
            <label className="field">
              <span>Identifiant du modèle</span>
              <input
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder="gpt-5.5"
              />
            </label>
            <label className="field">
              <span>Instructions du chat</span>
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
                <h3>Voix de l’assistant</h3>
                <p>La voix est synthétique et générée par IA.</p>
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
        </div>
      </motion.aside>
    </>
  );
}

export default App;
