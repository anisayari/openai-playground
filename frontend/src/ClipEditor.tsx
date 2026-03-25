import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  artifactUrl,
  enqueueClipRender,
  fetchJob,
  fetchTranscript,
  patchJobClips,
  pickClip,
} from './api';
import type { JobRecord, TranscriptSegment } from './types';

function formatSeconds(value: number) {
  const total = Math.max(0, Math.floor(value));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  const cs = Math.floor((value % 1) * 100);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function toTimecode(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const f = Math.floor((seconds % 1) * 24);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}:${String(f).padStart(2, '0')}`;
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

const TARGET_CROP_ASPECT = 9 / 16;
const FALLBACK_WAVEFORM_BARS = Array.from({ length: 120 }, (_, i) => 0.2 + (((i * 17) % 14) / 20));

function getCropFrame(meta: JobRecord['source_video_meta'], cropCenterX: number, cropCenterY: number) {
  const width = meta?.width ?? 16;
  const height = meta?.height ?? 9;
  const sourceAspect = width / height;
  const targetAspect = TARGET_CROP_ASPECT;

  if (sourceAspect >= targetAspect) {
    const frameWidth = (targetAspect / sourceAspect) * 100;
    const left = Math.min(Math.max(cropCenterX * 100 - frameWidth / 2, 0), 100 - frameWidth);
    return { left: `${left}%`, top: '0%', width: `${frameWidth}%`, height: '100%' };
  }

  const frameHeight = (sourceAspect / targetAspect) * 100;
  const top = Math.min(Math.max(cropCenterY * 100 - frameHeight / 2, 0), 100 - frameHeight);
  return { left: '0%', top: `${top}%`, width: '100%', height: `${frameHeight}%` };
}

function cropCenterFromPointer(meta: JobRecord['source_video_meta'], rect: DOMRect, clientX: number, clientY: number) {
  const width = meta?.width ?? 16;
  const height = meta?.height ?? 9;
  const sourceAspect = width / height;
  const targetAspect = TARGET_CROP_ASPECT;
  const pointerX = clamp01((clientX - rect.left) / rect.width);
  const pointerY = clamp01((clientY - rect.top) / rect.height);

  if (sourceAspect >= targetAspect) {
    const frameWidth = targetAspect / sourceAspect;
    return {
      cropCenterX: Math.min(Math.max(pointerX, frameWidth / 2), 1 - frameWidth / 2),
      cropCenterY: 0.5,
    };
  }

  const frameHeight = sourceAspect / targetAspect;
  return {
    cropCenterX: 0.5,
    cropCenterY: Math.min(Math.max(pointerY, frameHeight / 2), 1 - frameHeight / 2),
  };
}

function buildWaveformBars(audioBuffer: AudioBuffer, barsCount = 120) {
  const channelData = audioBuffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channelData.length / barsCount));
  const peaks: number[] = [];

  for (let i = 0; i < barsCount; i += 1) {
    const start = i * blockSize;
    const end = Math.min(channelData.length, start + blockSize);
    let peak = 0;
    for (let j = start; j < end; j += 1) {
      const value = Math.abs(channelData[j]);
      if (value > peak) peak = value;
    }
    peaks.push(peak);
  }

  const maxPeak = Math.max(...peaks, 0.001);
  return peaks.map((peak) => Math.max(0.08, peak / maxPeak));
}

export function ClipEditor(props: {
  job: JobRecord;
  clipIndex: number;
  onJobUpdated: (j: JobRecord) => void;
  onCancel: () => void;
}) {
  const { job, clipIndex, onJobUpdated, onCancel } = props;
  const clip = pickClip(job, clipIndex);
  const cropPreviewRef = useRef<HTMLVideoElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const sourceFrameRef = useRef<HTMLDivElement>(null);
  const cropModalFrameRef = useRef<HTMLDivElement>(null);
  const cropModalVideoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [duration, setDuration] = useState(0);
  const [playhead, setPlayhead] = useState(0);
  const [start, setStart] = useState(clip?.start ?? 0);
  const [end, setEnd] = useState(clip?.end ?? 0);
  const [cropCenterX, setCropCenterX] = useState(clip?.crop_center_x ?? 0.5);
  const [cropCenterY, setCropCenterY] = useState(clip?.crop_center_y ?? 0.5);
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [waveformBars, setWaveformBars] = useState<number[]>(FALLBACK_WAVEFORM_BARS);
  const [saving, setSaving] = useState(false);
  const [drag, setDrag] = useState<'start' | 'end' | 'range' | null>(null);
  const [playing, setPlaying] = useState(false);
  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [cropModalTime, setCropModalTime] = useState(clip?.start ?? 0);
  const [cropModalDragging, setCropModalDragging] = useState(false);
  const startRef = useRef(start);
  const endRef = useRef(end);
  const rangeDragOffsetRef = useRef(0);
  const rangePlayheadOffsetRef = useRef(0);
  startRef.current = start;
  endRef.current = end;
  const src = job.source_video_url ? artifactUrl(job.source_video_url) : '';
  const sourceMeta = job.source_video_meta;
  const cropFrame = getCropFrame(sourceMeta, cropCenterX, cropCenterY);

  /** Assombrissement hors crop sans box-shadow 9999px (évite tout débordement sous la vidéo). */
  const cropDimClipPath = useMemo(() => {
    const l = parseFloat(String(cropFrame.left));
    const t = parseFloat(String(cropFrame.top));
    const w = parseFloat(String(cropFrame.width));
    const h = parseFloat(String(cropFrame.height));
    const r = l + w;
    const b = t + h;
    if (Number.isNaN(l) || Number.isNaN(t)) return undefined;
    return `polygon(evenodd, 0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%, ${l}% ${t}%, ${r}% ${t}%, ${r}% ${b}%, ${l}% ${b}%, ${l}% ${t}%)`;
  }, [cropFrame.left, cropFrame.top, cropFrame.width, cropFrame.height]);

  const renderState = (job.metadata?.clip_render ?? {}) as { status?: string; clip_index?: number };

  const subtitle = useMemo(() => {
    if (playhead < start || playhead > end) return '';
    const seg = segments.find((s) => s.start <= playhead && s.end >= playhead);
    return seg?.text?.trim() ?? '';
  }, [playhead, segments, start, end]);

  useEffect(() => {
    if (!clip) return;
    setStart(clip.start);
    setEnd(clip.end);
    setCropCenterX(clip.crop_center_x ?? 0.5);
    setCropCenterY(clip.crop_center_y ?? 0.5);
    setCropModalTime(clip.start);
  }, [clip, clipIndex, job.id]);

  useEffect(() => {
    let cancelled = false;
    fetchTranscript(job.id)
      .then((data) => {
        if (!cancelled) setSegments(data.segments ?? []);
      })
      .catch(() => {
        if (!cancelled) setSegments([]);
      });
    return () => {
      cancelled = true;
    };
  }, [job.id]);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      try {
        const response = await fetch(src);
        if (!response.ok) throw new Error(`Waveform unavailable (${response.status})`);
        const bytes = await response.arrayBuffer();
        const AudioContextCtor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioContextCtor) throw new Error('AudioContext unsupported');
        const context = new AudioContextCtor();
        try {
          const buffer = await context.decodeAudioData(bytes.slice(0));
          if (!cancelled) {
            setWaveformBars(buildWaveformBars(buffer));
          }
        } finally {
          void context.close();
        }
      } catch {
        if (!cancelled) setWaveformBars(FALLBACK_WAVEFORM_BARS);
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => {
    if (renderState.status !== 'running' || renderState.clip_index !== clipIndex) return;
    const id = window.setInterval(() => {
      fetchJob(job.id).then(onJobUpdated).catch(() => {});
    }, 1200);
    return () => window.clearInterval(id);
  }, [renderState.status, renderState.clip_index, clipIndex, job.id, onJobUpdated]);

  useEffect(() => {
    if (!cropModalDragging || !cropModalFrameRef.current) return;
    const onMove = (e: PointerEvent) => {
      const target = cropModalFrameRef.current;
      if (!target) return;
      const next = cropCenterFromPointer(sourceMeta, target.getBoundingClientRect(), e.clientX, e.clientY);
      setCropCenterX(next.cropCenterX);
      setCropCenterY(next.cropCenterY);
    };
    const onUp = () => setCropModalDragging(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [cropModalDragging, sourceMeta]);

  useEffect(() => {
    if (!cropModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setCropModalOpen(false);
        setCropModalDragging(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cropModalOpen]);

  const seekToLocal = useCallback((t: number) => {
    const preview = cropPreviewRef.current;
    const source = videoRef.current;
    if (!preview) return;
    preview.currentTime = t;
    if (source) source.currentTime = t;
    setPlayhead(t);
  }, []);

  useEffect(() => {
    if (!drag || !duration) return;
    const onMove = (e: PointerEvent) => {
      const target = trackRef.current;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      const t = ratio * duration;
      if (drag === 'start') {
        const next = Math.min(Math.max(0, t), endRef.current - 0.25);
        setStart(next);
      } else if (drag === 'end') {
        const next = Math.max(Math.min(duration, t), startRef.current + 0.25);
        setEnd(next);
      } else {
        const clipDuration = endRef.current - startRef.current;
        const nextStart = Math.min(
          Math.max(0, t - rangeDragOffsetRef.current),
          Math.max(0, duration - clipDuration),
        );
        const nextEnd = nextStart + clipDuration;
        setStart(nextStart);
        setEnd(nextEnd);
        seekToLocal(Math.min(nextEnd, Math.max(nextStart, nextStart + rangePlayheadOffsetRef.current)));
      }
    };
    const onUp = () => setDrag(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [drag, duration, seekToLocal]);

  const onLoaded = () => {
    const preview = cropPreviewRef.current;
    const source = videoRef.current;
    if (!preview) return;
    setDuration(preview.duration || 0);
    const anchor = clip?.start ?? start;
    if (source) source.currentTime = anchor;
    seekToLocal(anchor);
  };

  const onTimeUpdate = () => {
    const preview = cropPreviewRef.current;
    const source = videoRef.current;
    if (!preview) return;
    const t = preview.currentTime;
    if (source && Math.abs(source.currentTime - t) > 0.08) source.currentTime = t;
    setPlayhead(t);
    if (t > end) {
      preview.pause();
      source?.pause();
      setPlaying(false);
      seekToLocal(end);
    }
  };

  const togglePlay = () => {
    const preview = cropPreviewRef.current;
    const source = videoRef.current;
    if (!preview) return;
    if (preview.paused) {
      if (preview.currentTime < start || preview.currentTime > end) seekToLocal(start);
      void preview.play();
      if (source) {
        source.currentTime = preview.currentTime;
        void source.play();
      }
      setPlaying(true);
    } else {
      preview.pause();
      source?.pause();
      setPlaying(false);
    }
  };

  const applyTrim = async () => {
    if (!clip) return;
    setSaving(true);
    try {
      const next = await patchJobClips(job.id, [
        { clip_index: clipIndex, start, end, crop_center_x: cropCenterX, crop_center_y: cropCenterY },
      ]);
      onJobUpdated(next);
    } catch {
      /* minimal */
    } finally {
      setSaving(false);
    }
  };

  const reexport = async () => {
    if (!clip) return;
    try {
      await enqueueClipRender(job.id, clipIndex);
      const next = await fetchJob(job.id);
      onJobUpdated(next);
    } catch {
      /* silent */
    }
  };

  const openCropModal = () => {
    const preview = cropPreviewRef.current;
    const source = videoRef.current;
    preview?.pause();
    source?.pause();
    setPlaying(false);
    setCropModalTime(Math.min(end, Math.max(start, playhead || start)));
    setCropModalOpen(true);
  };

  const resetCrop = () => {
    setCropCenterX(0.5);
    setCropCenterY(0.5);
  };

  if (!clip || !job.source_video_url) {
    return (
      <div className="mx-auto max-w-md rounded-lg border border-dashed border-outline-variant/40 p-6 text-center">
        <p className="text-[13px] text-on-surface">Vidéo source ou clip manquant.</p>
        <p className="mt-1 text-[12px] text-on-surface-variant">Retourne à la bibliothèque pour choisir un clip.</p>
      </div>
    );
  }

  const clipRenderBusy = renderState.status === 'running' && renderState.clip_index === clipIndex;
  const playPct = duration ? (playhead / duration) * 100 : 0;
  const rangeLeft = duration ? (start / duration) * 100 : 0;
  const rangeWidth = duration ? ((end - start) / duration) * 100 : 0;
  const previewObjectPosition = `${cropCenterX * 100}% ${cropCenterY * 100}%`;

  return (
    <div className="flex w-full flex-col gap-3">
      <div className="flex flex-col justify-between gap-2 border-b border-outline-variant/10 pb-2 md:flex-row md:items-center">
        <div className="min-w-0">
          <h2 className="font-headline text-[16px] font-black tracking-tight text-on-surface md:text-lg">Éditeur</h2>
          <p className="mt-0.5 truncate text-[12px] text-on-surface-variant">
            <span className="font-semibold text-primary">{job.source_label}</span>
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md bg-secondary-container px-3 py-1.5 text-[12px] font-bold text-on-secondary-container transition-opacity hover:opacity-90"
          >
            Retour
          </button>
          <button
            type="button"
            onClick={applyTrim}
            disabled={saving}
            className="rounded-md bg-primary px-3 py-1.5 text-[12px] font-bold text-on-primary transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {saving ? '…' : 'Sauvegarder'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-3">
        <div className="col-span-12 flex min-h-0 flex-col overflow-hidden rounded-lg border border-outline-variant/10 bg-surface-container-lowest lg:col-span-8">
          <div className="flex flex-1 items-center justify-center bg-[radial-gradient(circle_at_top,_rgba(0,0,0,0.16),_transparent_55%),linear-gradient(180deg,rgba(0,0,0,0.04),transparent)] p-4 md:p-6">
            <div className="relative w-full max-w-[360px] overflow-hidden rounded-[28px] border border-white/10 bg-black shadow-[0_24px_80px_rgba(0,0,0,0.35)]" style={{ aspectRatio: '9 / 16' }}>
              <video
                ref={cropPreviewRef}
                className="absolute inset-0 z-0 h-full w-full object-cover"
                src={src}
                preload="metadata"
                muted
                onLoadedMetadata={onLoaded}
                onTimeUpdate={onTimeUpdate}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                playsInline
                style={{ objectPosition: previewObjectPosition }}
              />
              <div className="pointer-events-none absolute inset-x-0 top-0 z-[1] h-28 bg-gradient-to-b from-black/65 via-black/20 to-transparent" />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] h-36 bg-gradient-to-t from-black/78 via-black/26 to-transparent" />
              <div className="absolute left-3 top-3 z-[2] rounded-full border border-white/15 bg-black/45 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.2em] text-white/90 backdrop-blur">
                Sortie 9:16
              </div>
              <div className="pointer-events-none absolute inset-0 z-[2] flex items-center justify-center">
                <button
                  type="button"
                  onClick={togglePlay}
                  className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full border border-white/25 bg-black/35 text-white backdrop-blur-sm transition-opacity hover:bg-black/50"
                  aria-label={playing ? 'Pause' : 'Lecture'}
                >
                  <span className="material-symbols-outlined text-4xl" style={{ fontVariationSettings: "'FILL' 1" }}>
                    {playing ? 'pause' : 'play_arrow'}
                  </span>
                </button>
              </div>
              {subtitle ? (
                <div className="pointer-events-none absolute bottom-16 left-1/2 z-[3] w-[86%] -translate-x-1/2 rounded-xl bg-black/72 px-3 py-2 text-center text-[12px] font-medium leading-snug text-white backdrop-blur-sm">
                  {subtitle}
                </div>
              ) : null}
              <div className="pointer-events-none absolute bottom-0 left-0 right-0 z-[3] p-3">
                <div className="flex items-center gap-3 font-mono text-[11px] text-white">
                  <span>{toTimecode(playhead)}</span>
                  <div className="relative h-1 flex-1 overflow-hidden rounded-full bg-white/20">
                    <div className="h-full bg-primary-container" style={{ width: `${playPct}%` }} />
                  </div>
                  <span>{toTimecode(duration)}</span>
                </div>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between border-t border-outline-variant/10 px-3 py-2">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={togglePlay}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-on-primary transition-opacity hover:opacity-90"
              >
                <span className="material-symbols-outlined text-2xl" style={{ fontVariationSettings: "'FILL' 1" }}>
                  {playing ? 'pause' : 'play_arrow'}
                </span>
              </button>
              <span className="text-[11px] text-on-surface-variant">Aperçu vertical 9:16 du rendu final</span>
            </div>
          </div>
        </div>

        <div className="col-span-12 flex flex-col gap-3 lg:col-span-4">
          <div className="flex-1 rounded-lg border border-outline-variant/10 bg-surface-container-low p-3">
            <h3 className="mb-3 flex items-center gap-1.5 font-headline text-[13px] font-bold">
              <span className="material-symbols-outlined text-[18px] text-primary">timer</span>
              Points IN / OUT
            </h3>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-on-surface-variant">Début (IN)</label>
                <div className="flex items-center gap-2 rounded-md border border-outline-variant/20 bg-surface-container-lowest p-2 transition-colors focus-within:border-primary/40">
                  <input
                    className="w-full border-none bg-transparent p-0 font-mono text-[14px] focus:ring-0"
                    type="text"
                    readOnly
                    value={toTimecode(start)}
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-on-surface-variant">Fin (OUT)</label>
                <div className="flex items-center gap-2 rounded-md border border-outline-variant/20 bg-surface-container-lowest p-2 transition-colors focus-within:border-primary/40">
                  <input
                    className="w-full border-none bg-transparent p-0 font-mono text-[14px] focus:ring-0"
                    type="text"
                    readOnly
                    value={toTimecode(end)}
                  />
                </div>
              </div>
              <div className="border-t border-surface-variant/40 pt-3">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-on-surface-variant">Durée sélection</span>
                  <span className="font-mono font-bold text-on-surface">{formatSeconds(end - start)}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-primary-container/25 bg-primary-container/15 p-3">
            <h4 className="mb-2 text-[10px] font-bold uppercase tracking-wide text-on-primary-container">Raccourcis</h4>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex items-center gap-2">
                <kbd className="rounded bg-white px-1.5 py-0.5 text-[10px] font-bold shadow-sm">I</kbd>
                <span className="text-[11px] font-medium text-on-primary-container/70">Point Entrée</span>
              </div>
              <div className="flex items-center gap-2">
                <kbd className="rounded bg-white px-1.5 py-0.5 text-[10px] font-bold shadow-sm">O</kbd>
                <span className="text-[11px] font-medium text-on-primary-container/70">Point Sortie</span>
              </div>
              <div className="flex items-center gap-2">
                <kbd className="rounded bg-white px-1.5 py-0.5 text-[10px] font-bold shadow-sm">SPACE</kbd>
                <span className="text-[11px] font-medium text-on-primary-container/70">Play / Pause</span>
              </div>
              <div className="flex items-center gap-2">
                <kbd className="rounded bg-white px-1.5 py-0.5 text-[10px] font-bold shadow-sm">← →</kbd>
                <span className="text-[11px] font-medium text-on-primary-container/70">Frame par frame</span>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-outline-variant/20 bg-surface-container-lowest p-3">
            <p className="font-headline text-[13px] font-bold text-on-surface">{clip.title}</p>
            <p className="mt-0.5 line-clamp-2 text-[11px] text-on-surface-variant">{clip.reason}</p>
            <div className="mt-3 overflow-hidden rounded-md border border-outline-variant/20 bg-black">
              <div
                ref={sourceFrameRef}
                className="relative w-full overflow-hidden"
                style={{ aspectRatio: `${sourceMeta?.width ?? 16} / ${sourceMeta?.height ?? 9}` }}
              >
                <video
                  ref={videoRef}
                  className="absolute inset-0 h-full w-full object-contain"
                  src={src}
                  muted
                  playsInline
                  preload="metadata"
                  onLoadedMetadata={(event) => {
                    event.currentTarget.currentTime = playhead || start;
                  }}
                />
                {cropDimClipPath ? (
                  <div className="pointer-events-none absolute inset-0 bg-black/55" style={{ clipPath: cropDimClipPath }} aria-hidden />
                ) : null}
                <div
                  className="pointer-events-none absolute border-2 border-primary-container"
                  style={{
                    ...cropFrame,
                    borderRadius: 12,
                    boxSizing: 'border-box',
                  }}
                >
                  <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                    9:16
                  </span>
                </div>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-on-surface-variant">Source 16:9 avec la zone réellement gardée pour la sortie verticale.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={openCropModal}
                className="rounded-lg border border-outline-variant/30 bg-surface-container-low px-3 py-2 text-xs font-semibold text-on-surface"
              >
                Recropper
              </button>
              <button
                type="button"
                onClick={resetCrop}
                className="rounded-lg border border-outline-variant/30 px-3 py-2 text-xs font-semibold text-on-surface-variant"
              >
                Recentrer
              </button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={reexport}
                disabled={!!clipRenderBusy}
                className="flex-1 rounded-md bg-primary px-3 py-2 text-[12px] font-bold text-on-primary disabled:opacity-60"
              >
                {clipRenderBusy ? 'Export…' : 'Re-générer le MP4'}
              </button>
            </div>
          </div>
        </div>

        <div className="col-span-12 rounded-lg border border-outline-variant/10 bg-surface-container-lowest p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="font-headline text-[12px] font-bold text-on-surface">Timeline</span>
            <div className="flex items-center gap-2 text-[10px] text-on-surface-variant">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
              <span>Source</span>
            </div>
          </div>

          <div className="relative">
            <div className="mb-2 flex justify-between px-1 font-mono text-[9px] text-on-surface-variant/70">
              <span>{formatSeconds(Math.max(0, start - 30))}</span>
              <span>{formatSeconds(start)}</span>
              <span>{formatSeconds((start + end) / 2)}</span>
              <span>{formatSeconds(end)}</span>
              <span>{formatSeconds(Math.min(duration, end + 30))}</span>
            </div>
            <div
              ref={trackRef}
              className="relative h-20 cursor-pointer overflow-hidden rounded-md border border-outline-variant/10 bg-surface-container-low"
              role="slider"
              aria-label="Timeline"
              onPointerDown={(e) => {
                if (!trackRef.current || !duration) return;
                const rect = trackRef.current.getBoundingClientRect();
                const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                seekToLocal(ratio * duration);
              }}
            >
              <div className="pointer-events-none absolute inset-0 flex items-center gap-[2px] px-3">
                {waveformBars.map((bar, i) => (
                  <div
                    key={i}
                    className="waveform-bar bg-on-surface/55"
                    style={{ height: `${Math.max(10, Math.round(bar * 58))}px` }}
                  />
                ))}
              </div>
              <div
                className="absolute inset-y-0 border-x-2 border-primary bg-primary-container/18"
                style={{ left: `${rangeLeft}%`, width: `${rangeWidth}%` }}
              >
                <div
                  className="absolute inset-[2px] cursor-grab rounded-[4px] border border-primary/15 bg-primary/8 active:cursor-grabbing"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    if (!trackRef.current || !duration) return;
                    cropPreviewRef.current?.pause();
                    videoRef.current?.pause();
                    setPlaying(false);
                    const rect = trackRef.current.getBoundingClientRect();
                    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                    const pointerTime = ratio * duration;
                    rangeDragOffsetRef.current = pointerTime - startRef.current;
                    rangePlayheadOffsetRef.current = Math.min(endRef.current - startRef.current, Math.max(0, playhead - startRef.current));
                    setDrag('range');
                  }}
                >
                  <div className="absolute inset-x-0 top-1 flex justify-center">
                    <span className="rounded-full bg-black/35 px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wide text-white/90">
                      {formatSeconds(end - start)}
                    </span>
                  </div>
                </div>
                <div
                  className="absolute inset-y-0 z-[2] flex w-4 translate-x-[-50%] cursor-ew-resize flex-col items-center justify-center"
                  style={{ left: 0 }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setDrag('start');
                  }}
                >
                  <div className="h-10 w-1.5 rounded-full bg-primary" />
                </div>
                <div
                  className="absolute inset-y-0 z-[2] flex w-4 translate-x-[-50%] cursor-ew-resize flex-col items-center justify-center"
                  style={{ left: '100%' }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setDrag('end');
                  }}
                >
                  <div className="h-10 w-1.5 rounded-full bg-primary" />
                </div>
              </div>
              <div
                className="pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 bg-error"
                style={{ left: `${playPct}%` }}
              >
                <div className="absolute top-0 -translate-x-1/2 border-l-[6px] border-r-[6px] border-t-[8px] border-l-transparent border-r-transparent border-t-error" />
              </div>
            </div>
          </div>

          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-xs text-on-surface-variant">
              Début (s)
              <input
                type="number"
                step={0.05}
                className="rounded-lg border border-outline-variant/30 bg-surface-container-low px-3 py-2 text-on-surface"
                value={Number(start.toFixed(2))}
                onChange={(e) => setStart(Math.min(end - 0.25, Math.max(0, Number(e.target.value))))}
              />
            </label>
            <label className="grid gap-1 text-xs text-on-surface-variant">
              Fin (s)
              <input
                type="number"
                step={0.05}
                className="rounded-lg border border-outline-variant/30 bg-surface-container-low px-3 py-2 text-on-surface"
                value={Number(end.toFixed(2))}
                onChange={(e) => setEnd(Math.max(start + 0.25, Math.min(duration, Number(e.target.value))))}
              />
            </label>
          </div>
        </div>
      </div>

      {cropModalOpen ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
          <button type="button" className="absolute inset-0 bg-black/72 backdrop-blur-[2px]" aria-label="Fermer" onClick={() => setCropModalOpen(false)} />
          <div className="relative z-[1] flex w-full max-w-5xl flex-col gap-3 rounded-2xl border border-white/10 bg-[#111315] p-4 shadow-[0_32px_120px_rgba(0,0,0,0.45)]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-headline text-[15px] font-bold text-white">Recrop sur image figée</h3>
                <p className="mt-1 text-[12px] text-white/65">
                  Déplace le cadre 9:16 sur la frame courante, puis ferme la popup pour revenir à l’éditeur.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCropModalOpen(false)}
                className="rounded-lg border border-white/10 px-3 py-1.5 text-[12px] font-semibold text-white/80 transition-colors hover:bg-white/6"
              >
                Fermer
              </button>
            </div>

            <div
              ref={cropModalFrameRef}
              className="relative overflow-hidden rounded-xl bg-black"
              style={{ aspectRatio: `${sourceMeta?.width ?? 16} / ${sourceMeta?.height ?? 9}` }}
            >
              <video
                ref={cropModalVideoRef}
                className="absolute inset-0 h-full w-full object-contain"
                src={src}
                muted
                playsInline
                preload="metadata"
                onLoadedMetadata={(event) => {
                  event.currentTarget.currentTime = cropModalTime;
                  event.currentTarget.pause();
                }}
              />
              {cropDimClipPath ? (
                <div className="pointer-events-none absolute inset-0 bg-black/58" style={{ clipPath: cropDimClipPath }} aria-hidden />
              ) : null}
              <div
                className="absolute cursor-grab border-2 border-[#fff3ac] active:cursor-grabbing"
                style={{
                  ...cropFrame,
                  borderRadius: 16,
                  boxSizing: 'border-box',
                }}
                onPointerDown={(event) => {
                  if (!cropModalFrameRef.current) return;
                  event.preventDefault();
                  const next = cropCenterFromPointer(sourceMeta, cropModalFrameRef.current.getBoundingClientRect(), event.clientX, event.clientY);
                  setCropCenterX(next.cropCenterX);
                  setCropCenterY(next.cropCenterY);
                  setCropModalDragging(true);
                }}
              >
                <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                  9:16
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/65">
              <span>Frame de référence: {toTimecode(cropModalTime)}</span>
              <span>Centre crop: X {cropCenterX.toFixed(2)} · Y {cropCenterY.toFixed(2)}</span>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
