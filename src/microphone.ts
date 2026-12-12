export type Recording = { finish: () => void };

export async function recordMicrophone(
  signal: AbortSignal,
  onReady: (recording: Blob) => void,
  onError: (message: string) => void,
): Promise<Recording | undefined> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  // A browser permission prompt may resolve after leaving the voice screen.
  if (signal.aborted) {
    release();
    return;
  }
  try {
    const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"]
      .find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    let submit = false;

    function dispose() {
      signal.removeEventListener("abort", dispose);
      recorder.onstop = null;
      recorder.onerror = null;
      recorder.ondataavailable = null;
      if (recorder.state !== "inactive") recorder.stop();
      release();
    }

    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.onerror = () => {
      dispose();
      onError("Recording failed. No audio was sent.");
    };
    recorder.onstop = () => {
      dispose();
      if (signal.aborted) return;
      if (!submit || !chunks.length) {
        onError("Recording ended without usable audio. No audio was sent.");
        return;
      }
      onReady(new Blob(chunks, { type: recorder.mimeType || chunks[0].type }));
    };
    recorder.start();
    signal.addEventListener("abort", dispose, { once: true });
    return {
      finish() {
        if (recorder.state !== "recording") return;
        submit = true;
        recorder.stop();
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}

export function recordingFilename(type: string) {
  if (type.startsWith("audio/mp4")) return "recording.m4a";
  if (type.startsWith("audio/ogg")) return "recording.ogg";
  return "recording.webm";
}
