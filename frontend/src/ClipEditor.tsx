import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  artifactUrl,
  enqueueClipRender,
  fetchComposition,
  fetchJob,
  fetchTranscript,
  patchJobClips,
  pickClip,
  saveComposition,
  uploadCompositionMedia,
} from './api';
import { CAPTION_TEMPLATES, captionAtTime, normalizeCaptions } from './captions';
import { CaptionOverlay } from './components/CaptionOverlay';
import type { ClipComposition, CompositionItem, JobRecord, TranscriptSegment } from './types';

const TOOL_ITEMS = [
  ['closed_caption', 'Sous-titres'],
  ['cloud_upload', 'Médias'],
  ['title', 'Texte'],
] as const;

const WAVEFORM = Array.from({ length: 150 }, (_, index) => 12 + ((index * 31) % 42));
const CAPTION_LAYER_ID = '__captions__';

function formatTime(seconds: number) {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${rest.toFixed(2).padStart(5, '0')}`;
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function itemColor(item: CompositionItem) {
  if (item.kind === 'image') return '#62e6ff';
  if (item.kind === 'video') return '#5577ff';
  return '#ff6b4a';
}

export function ClipEditor(props: {
  job: JobRecord;
  clipIndex: number;
  onJobUpdated: (job: JobRecord) => void;
  onCancel: () => void;
}) {
  const { job, clipIndex, onJobUpdated, onCancel } = props;
  const clip = pickClip(job, clipIndex);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const overlayVideoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const loadedRef = useRef(false);
  const textIdRef = useRef(0);
  const [composition, setComposition] = useState<ClipComposition | null>(null);
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState('Sous-titres');
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [exporting, setExporting] = useState(false);
  const [timelineZoom, setTimelineZoom] = useState(1);
  const [dragState, setDragState] = useState<{
    id: string;
    mode: 'move' | 'resize' | 'timeline';
    pointerX: number;
    pointerY: number;
    x: number;
    y: number;
    width: number;
    height: number;
    start: number;
    fontSize: number;
  } | null>(null);

  const sourceUrl = job.source_video_url ? artifactUrl(job.source_video_url) : '';
  const duration = clip?.duration ?? 1;
  const selectedItem = composition?.items.find((item) => item.id === selectedId) ?? null;
  const captions = normalizeCaptions(composition?.captions);
  const captionsSelected = selectedId === CAPTION_LAYER_ID;
  const captionsVisible = captions.enabled;
  const currentGlobalTime = (clip?.start ?? 0) + playhead;
  const caption = useMemo(() => captionAtTime(segments, currentGlobalTime), [currentGlobalTime, segments]);

  useEffect(() => {
    loadedRef.current = false;
    Promise.all([fetchComposition(job.id, clipIndex), fetchTranscript(job.id).catch(() => ({ segments: [] }))])
      .then(([nextComposition, transcript]) => {
        setComposition({ ...nextComposition, captions: normalizeCaptions(nextComposition.captions) });
        setSegments(transcript.segments ?? []);
        loadedRef.current = true;
      })
      .catch(() => setComposition(null));
  }, [clipIndex, job.id]);

  useEffect(() => {
    if (!composition || !loadedRef.current) return;
    const timer = window.setTimeout(() => {
      setSaveState('saving');
      saveComposition(composition)
        .then(() => {
          setSaveState('saved');
        })
        .catch(() => setSaveState('error'));
    }, 700);
    return () => window.clearTimeout(timer);
  }, [composition]);

  const updateItem = useCallback((id: string, patch: Partial<CompositionItem>) => {
    setComposition((current) => current ? {
      ...current,
      items: current.items.map((item) => item.id === id ? { ...item, ...patch } : item),
    } : current);
  }, []);

  const updateCaptions = useCallback((patch: Partial<ClipComposition['captions']>) => {
    setComposition((current) => current ? {
      ...current,
      captions: { ...normalizeCaptions(current.captions), ...patch },
    } : current);
  }, []);

  useEffect(() => {
    if (!dragState || !composition) return;
    const move = (event: PointerEvent) => {
      if (dragState.mode === 'timeline') {
        const timeline = document.querySelector<HTMLElement>('[data-editor-timeline]');
        if (!timeline) return;
        const rect = timeline.getBoundingClientRect();
        const delta = ((event.clientX - dragState.pointerX) / rect.width) * duration;
        const item = composition.items.find((entry) => entry.id === dragState.id);
        if (!item) return;
        updateItem(item.id, { start: clamp(dragState.start + delta, 0, Math.max(0, duration - item.duration)) });
        return;
      }
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const dx = (event.clientX - dragState.pointerX) / rect.width;
      const dy = (event.clientY - dragState.pointerY) / rect.height;
      if (dragState.id === CAPTION_LAYER_ID) {
        if (dragState.mode === 'move') {
          updateCaptions({
            x: clamp(dragState.x + dx, 0, 1 - dragState.width),
            y: clamp(dragState.y + dy, 0, 1 - dragState.height),
          });
        } else {
          const nextWidth = clamp(dragState.width + dx, 0.2, 1 - dragState.x);
          const nextHeight = clamp(dragState.height + dy, 0.07, 1 - dragState.y);
          const scale = Math.min(nextWidth / dragState.width, nextHeight / dragState.height);
          updateCaptions({
            width: nextWidth,
            height: nextHeight,
            font_size: clamp(Math.round(dragState.fontSize * scale), 24, 180),
          });
        }
        return;
      }
      if (dragState.mode === 'move') {
        updateItem(dragState.id, {
          x: clamp(dragState.x + dx, 0, 1 - dragState.width),
          y: clamp(dragState.y + dy, 0, 1 - dragState.height),
        });
      } else {
        updateItem(dragState.id, {
          width: clamp(dragState.width + dx, 0.08, 1 - dragState.x),
          height: clamp(dragState.height + dy, 0.06, 1 - dragState.y),
        });
      }
    };
    const stop = () => setDragState(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
  }, [composition, dragState, duration, updateCaptions, updateItem]);

  const syncOverlayVideos = useCallback((localTime: number, shouldPlay: boolean) => {
    if (!composition) return;
    composition.items.filter((item) => item.kind === 'video').forEach((item) => {
      const node = overlayVideoRefs.current[item.id];
      if (!node) return;
      const inside = localTime >= item.start && localTime <= item.start + item.duration;
      if (!inside) {
        node.pause();
        return;
      }
      const itemTime = Math.max(0, localTime - item.start);
      if (Math.abs(node.currentTime - itemTime) > 0.18) node.currentTime = itemTime;
      node.volume = clamp(item.volume, 0, 1);
      if (shouldPlay) void node.play().catch(() => {});
      else node.pause();
    });
  }, [composition]);

  const seek = useCallback((localTime: number) => {
    const next = clamp(localTime, 0, duration);
    setPlayhead(next);
    if (videoRef.current && clip) videoRef.current.currentTime = clip.start + next;
    syncOverlayVideos(next, false);
  }, [clip, duration, syncOverlayVideos]);

  const togglePlayback = () => {
    const video = videoRef.current;
    if (!video || !clip) return;
    if (playing) {
      video.pause();
      syncOverlayVideos(playhead, false);
      setPlaying(false);
      return;
    }
    if (playhead >= duration) seek(0);
    void video.play()
      .then(() => {
        syncOverlayVideos(playhead, true);
        setPlaying(true);
      })
      .catch(() => {
        syncOverlayVideos(playhead, false);
        setPlaying(false);
      });
  };

  const addText = () => {
    if (!composition) return;
    const next: CompositionItem = {
      id: `text-${job.id}-${clipIndex}-${textIdRef.current += 1}`,
      kind: 'text',
      name: 'Texte',
      text: 'Ton texte ici',
      start: playhead,
      duration: Math.min(4, duration - playhead),
      x: 0.15,
      y: 0.18,
      width: 0.7,
      height: 0.09,
      z_index: Math.max(10, ...composition.items.map((item) => item.z_index + 1)),
      opacity: 1,
      volume: 0,
      rotation: 0,
      style: { fontSize: 42, color: '#ffffff', background: 'transparent', fontWeight: 800 },
    };
    setComposition({ ...composition, items: [...composition.items, next] });
    setSelectedId(next.id);
    setActiveTool('Texte');
  };

  const uploadMedia = async (file: File) => {
    if (!composition) return;
    setSaveState('saving');
    try {
      const item = await uploadCompositionMedia(job.id, clipIndex, file, playhead);
      setComposition({ ...composition, items: [...composition.items, item] });
      setSelectedId(item.id);
      setActiveTool('Médias');
    } catch {
      setSaveState('error');
    }
  };

  const removeSelected = () => {
    if (!composition || !selectedId) return;
    setComposition({ ...composition, items: composition.items.filter((item) => item.id !== selectedId) });
    setSelectedId(null);
  };

  const persistAll = async () => {
    if (!composition || !clip) return;
    setSaveState('saving');
    try {
      await saveComposition(composition);
      const updated = await patchJobClips(job.id, [{
        clip_index: clipIndex,
        start: clip.start,
        end: clip.end,
        crop_center_x: clip.crop_center_x,
        crop_center_y: clip.crop_center_y,
      }]);
      onJobUpdated(updated);
      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  };

  const exportVideo = async () => {
    if (!composition) return;
    setExporting(true);
    try {
      await saveComposition(composition);
      await enqueueClipRender(job.id, clipIndex);
      const poll = window.setInterval(() => {
        fetchJob(job.id).then((next) => {
          onJobUpdated(next);
          const state = next.metadata?.clip_render as { status?: string } | undefined;
          if (state?.status !== 'running') {
            window.clearInterval(poll);
            setExporting(false);
          }
        }).catch(() => {
          window.clearInterval(poll);
          setExporting(false);
        });
      }, 1200);
    } catch {
      setExporting(false);
    }
  };

  if (!clip || !sourceUrl || !composition) {
    return <div className="flex min-h-screen items-center justify-center bg-[#070b14] text-white/45">Chargement de l’éditeur…</div>;
  }

  const visibleItems = composition.items.filter((item) => playhead >= item.start && playhead <= item.start + item.duration);
  const objectPosition = `${clip.crop_center_x * 100}% ${clip.crop_center_y * 100}%`;

  return (
    <div className="flex h-screen min-h-[680px] flex-col overflow-hidden bg-[#070b14] text-white">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#62e6ff]/10 bg-[#09111e] px-5">
        <div className="flex min-w-0 items-center gap-4">
          <button type="button" onClick={onCancel} className="text-white/55 hover:text-white"><span className="material-symbols-outlined">arrow_back</span></button>
          <div className="min-w-0">
            <p className="text-[9px] font-extrabold uppercase tracking-[0.22em] text-[#62e6ff]/65">Cutline editor</p>
            <h1 className="max-w-[420px] truncate text-[13px] font-semibold text-white/75">{clip.title}</h1>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className={`mr-2 text-[11px] ${saveState === 'error' ? 'text-red-300' : 'text-white/35'}`}>
            {saveState === 'saving' ? 'Sauvegarde…' : saveState === 'error' ? 'Erreur de sauvegarde' : 'Sauvegardé'}
          </span>
          <button type="button" onClick={persistAll} className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-4 py-2 text-[12px] font-semibold text-white hover:bg-white/[0.08]">Sauvegarder</button>
          <button type="button" onClick={exportVideo} disabled={exporting} className="rounded-lg bg-[#ff6b4a] px-5 py-2 text-[12px] font-extrabold text-[#070b14] hover:bg-[#ff866b] disabled:opacity-55">
            {exporting ? 'Export…' : 'Exporter'}
          </button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-[330px_1fr_88px]">
        <aside className="flex min-h-0 flex-col border-r border-[#62e6ff]/10 bg-[#09111e]">
          <div className="border-b border-white/[0.06] px-4 py-4">
            <p className="text-[11px] font-bold text-white">Transcription</p>
            <p className="mt-1 text-[10px] text-white/35">Cliquez sur une phrase pour déplacer la lecture.</p>
          </div>
          <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-3">
            {segments.filter((segment) => segment.end >= clip.start && segment.start <= clip.end).map((segment, index) => {
              const active = segment.start <= currentGlobalTime && segment.end >= currentGlobalTime;
              return (
                <button key={`${segment.start}-${index}`} type="button" onClick={() => seek(segment.start - clip.start)} className="mb-2 block w-full text-left">
                  <span className={`text-[12px] leading-6 ${active ? 'text-white' : 'text-white/68'}`}>
                    <small className={`mr-1 rounded px-1.5 py-1 text-[9px] ${active ? 'bg-[#ff6b4a] text-[#070b14]' : 'bg-white/[0.07] text-white/45'}`}>{Math.max(0, segment.start - clip.start).toFixed(2)}s</small>
                    {segment.text}
                  </span>
                </button>
              );
            })}
            {!segments.length ? <p className="text-[12px] leading-6 text-white/40">{clip.transcript_excerpt || 'Transcription indisponible.'}</p> : null}
          </div>

          {captionsSelected ? (
            <div className="border-t border-[#62e6ff]/10 bg-[#0d1625] p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <strong className="text-[12px]">Style des sous-titres</strong>
                  <p className="mt-1 text-[9px] text-white/35">Cliquez-glissez le texte dans l’aperçu.</p>
                </div>
                <button
                  type="button"
                  onClick={() => updateCaptions({ enabled: !captions.enabled })}
                  className={`rounded-full px-2.5 py-1 text-[9px] font-bold ${captions.enabled ? 'bg-[#62e6ff]/12 text-[#62e6ff]' : 'bg-white/[0.06] text-white/35'}`}
                >
                  {captions.enabled ? 'Actifs' : 'Masqués'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {CAPTION_TEMPLATES.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    onClick={() => updateCaptions({ template: template.id })}
                    className={`min-w-0 rounded-lg border p-2 text-left transition ${captions.template === template.id ? 'border-[#62e6ff]/55 bg-[#62e6ff]/8' : 'border-white/[0.08] bg-white/[0.025] hover:border-white/20'}`}
                  >
                    <span className={`block truncate text-[10px] font-black ${template.id === 'box' ? 'rounded bg-[#ff6b4a] px-1.5 py-1 text-[#070b14]' : template.id === 'karaoke' ? 'uppercase text-[#ff6b4a]' : 'text-white'}`}>
                      {template.sample}
                    </span>
                    <strong className="mt-2 block text-[10px] text-white/75">{template.label}</strong>
                    <small className="mt-0.5 block truncate text-[8px] text-white/32">{template.description}</small>
                  </button>
                ))}
              </div>
              <label className="editor-property mt-3">
                <span>Taille {captions.font_size}px</span>
                <input type="range" min="24" max="180" step="2" value={captions.font_size} onChange={(event) => updateCaptions({ font_size: Number(event.target.value) })} />
              </label>
            </div>
          ) : selectedItem ? (
            <div className="border-t border-[#62e6ff]/10 bg-[#0d1625] p-4">
              <div className="mb-3 flex items-center justify-between">
                <strong className="truncate text-[12px]">{selectedItem.name}</strong>
                <button type="button" onClick={removeSelected} className="text-white/40 hover:text-red-300"><span className="material-symbols-outlined text-[18px]">delete</span></button>
              </div>
              {selectedItem.kind === 'text' ? (
                <input value={selectedItem.text ?? ''} onChange={(event) => updateItem(selectedItem.id, { text: event.target.value })} className="mb-3 h-9 w-full rounded-md border border-white/[0.1] bg-white/[0.04] px-3 text-[11px] outline-none" />
              ) : null}
              <div className="grid grid-cols-2 gap-2">
                <label className="editor-property"><span>Début</span><input type="number" step="0.1" value={Number(selectedItem.start.toFixed(2))} onChange={(event) => updateItem(selectedItem.id, { start: clamp(Number(event.target.value), 0, duration) })} /></label>
                <label className="editor-property"><span>Durée</span><input type="number" step="0.1" value={Number(selectedItem.duration.toFixed(2))} onChange={(event) => updateItem(selectedItem.id, { duration: clamp(Number(event.target.value), 0.1, duration - selectedItem.start) })} /></label>
                <label className="editor-property col-span-2"><span>Opacité {Math.round(selectedItem.opacity * 100)}%</span><input type="range" min="0" max="1" step="0.05" value={selectedItem.opacity} onChange={(event) => updateItem(selectedItem.id, { opacity: Number(event.target.value) })} /></label>
              </div>
            </div>
          ) : null}
        </aside>

        <main className="relative flex min-h-0 flex-col">
          <div className="flex h-12 shrink-0 items-center justify-center border-b border-white/[0.05] text-[10px] font-bold uppercase tracking-[0.18em] text-white/38">
            Aperçu vertical · 1080 × 1920
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#070b14] px-10 py-5">
            <div
              ref={canvasRef}
              className="relative h-full max-h-[610px] overflow-hidden bg-[#111b2b] shadow-[0_24px_90px_rgba(0,0,0,.6)] ring-1 ring-[#62e6ff]/10"
              style={{ aspectRatio: '9 / 16', containerType: 'size' }}
              onPointerDown={() => setSelectedId(null)}
            >
              <video
                ref={videoRef}
                src={sourceUrl}
                playsInline
                preload="metadata"
                className="absolute inset-0 h-full w-full object-cover"
                style={{ objectPosition }}
                onLoadedMetadata={(event) => { event.currentTarget.currentTime = clip.start; }}
                onTimeUpdate={(event) => {
                  const local = event.currentTarget.currentTime - clip.start;
                  if (local >= duration) {
                    event.currentTarget.pause();
                    setPlaying(false);
                    seek(duration);
                  } else {
                    setPlayhead(Math.max(0, local));
                    syncOverlayVideos(Math.max(0, local), !event.currentTarget.paused);
                  }
                }}
                onPause={() => setPlaying(false)}
                onPlay={() => setPlaying(true)}
              />

              {visibleItems.map((item) => (
                <div
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  className={`absolute select-none ${selectedId === item.id ? 'outline outline-2 outline-[#62e6ff]' : ''}`}
                  style={{
                    left: `${item.x * 100}%`,
                    top: `${item.y * 100}%`,
                    width: `${item.width * 100}%`,
                    height: `${item.height * 100}%`,
                    opacity: item.opacity,
                    zIndex: item.z_index,
                    transform: `rotate(${item.rotation}deg)`,
                  }}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    setSelectedId(item.id);
                    setDragState({
                      id: item.id,
                      mode: 'move',
                      pointerX: event.clientX,
                      pointerY: event.clientY,
                      x: item.x,
                      y: item.y,
                      width: item.width,
                      height: item.height,
                      start: item.start,
                      fontSize: 0,
                    });
                  }}
                >
                  {item.kind === 'image' && item.asset_url ? <img src={artifactUrl(item.asset_url)} alt="" className="pointer-events-none h-full w-full object-contain" /> : null}
                  {item.kind === 'video' && item.asset_url ? (
                    <video
                      ref={(node) => { overlayVideoRefs.current[item.id] = node; }}
                      src={artifactUrl(item.asset_url)}
                      playsInline
                      muted={item.volume === 0}
                      className="pointer-events-none h-full w-full object-contain"
                    />
                  ) : null}
                  {item.kind === 'text' ? (
                    <div className="flex h-full w-full items-center justify-center text-center font-black uppercase leading-none text-white" style={{
                      color: String(item.style.color ?? '#ffffff'),
                      fontSize: 'clamp(12px, 1.4vw, 24px)',
                      fontWeight: Number(item.style.fontWeight ?? 800),
                      background: String(item.style.background ?? 'transparent'),
                    }}>{item.text}</div>
                  ) : null}
                  {selectedId === item.id ? (
                    <>
                      <span className="absolute -left-1.5 -top-1.5 h-3 w-3 rounded-full border border-[#070b14] bg-[#62e6ff]" />
                      <span className="absolute -right-1.5 -top-1.5 h-3 w-3 rounded-full border border-[#070b14] bg-[#62e6ff]" />
                      <span className="absolute -bottom-1.5 -left-1.5 h-3 w-3 rounded-full border border-[#070b14] bg-[#62e6ff]" />
                      <button
                        type="button"
                        className="absolute -bottom-2 -right-2 h-4 w-4 rounded-full border border-[#070b14] bg-[#62e6ff]"
                        onPointerDown={(event) => {
                          event.stopPropagation();
                          setDragState({
                            id: item.id,
                            mode: 'resize',
                            pointerX: event.clientX,
                            pointerY: event.clientY,
                            x: item.x,
                            y: item.y,
                            width: item.width,
                            height: item.height,
                            start: item.start,
                            fontSize: 0,
                          });
                        }}
                      />
                    </>
                  ) : null}
                </div>
              ))}

              {captionsVisible && (caption || captionsSelected) ? (
                <div
                  role="button"
                  tabIndex={0}
                  className={`absolute z-[80] select-none ${captionsSelected ? 'outline outline-2 outline-[#62e6ff]' : ''}`}
                  style={{
                    left: `${captions.x * 100}%`,
                    top: `${captions.y * 100}%`,
                    width: `${captions.width * 100}%`,
                    height: `${captions.height * 100}%`,
                  }}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    setSelectedId(CAPTION_LAYER_ID);
                    setActiveTool('Sous-titres');
                    setDragState({
                      id: CAPTION_LAYER_ID,
                      mode: 'move',
                      pointerX: event.clientX,
                      pointerY: event.clientY,
                      x: captions.x,
                      y: captions.y,
                      width: captions.width,
                      height: captions.height,
                      start: 0,
                      fontSize: captions.font_size,
                    });
                  }}
                >
                  <CaptionOverlay text={caption || 'Votre sous-titre'} settings={captions} className="pointer-events-none" />
                  {captionsSelected ? (
                    <>
                      <span className="absolute -left-1.5 -top-1.5 h-3 w-3 rounded-full border border-[#070b14] bg-[#62e6ff]" />
                      <span className="absolute -right-1.5 -top-1.5 h-3 w-3 rounded-full border border-[#070b14] bg-[#62e6ff]" />
                      <span className="absolute -bottom-1.5 -left-1.5 h-3 w-3 rounded-full border border-[#070b14] bg-[#62e6ff]" />
                      <button
                        type="button"
                        aria-label="Redimensionner les sous-titres"
                        className="absolute -bottom-2 -right-2 h-4 w-4 rounded-full border border-[#070b14] bg-[#62e6ff]"
                        onPointerDown={(event) => {
                          event.stopPropagation();
                          setDragState({
                            id: CAPTION_LAYER_ID,
                            mode: 'resize',
                            pointerX: event.clientX,
                            pointerY: event.clientY,
                            x: captions.x,
                            y: captions.y,
                            width: captions.width,
                            height: captions.height,
                            start: 0,
                            fontSize: captions.font_size,
                          });
                        }}
                      />
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
          <div className="flex h-12 shrink-0 items-center justify-center gap-8 border-t border-white/[0.05]">
            <button type="button" onClick={() => seek(Math.max(0, playhead - 0.1))} className="text-white/55"><span className="material-symbols-outlined text-[18px]">skip_previous</span></button>
            <button type="button" onClick={togglePlayback} className="text-white"><span className="material-symbols-outlined text-[24px]">{playing ? 'pause' : 'play_arrow'}</span></button>
            <button type="button" onClick={() => seek(Math.min(duration, playhead + 0.1))} className="text-white/55"><span className="material-symbols-outlined text-[18px]">skip_next</span></button>
            <strong className="font-mono text-[12px]">{formatTime(playhead)} <span className="text-white/35">/ {formatTime(duration)}</span></strong>
          </div>
        </main>

        <aside className="custom-scrollbar flex flex-col items-center gap-4 overflow-y-auto border-l border-[#62e6ff]/10 bg-[#09111e] py-5">
          {TOOL_ITEMS.map(([icon, label]) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                setActiveTool(label);
                if (label === 'Médias') mediaInputRef.current?.click();
                if (label === 'Texte') addText();
                if (label === 'Sous-titres') {
                  setSelectedId(CAPTION_LAYER_ID);
                  if (!captions.enabled) updateCaptions({ enabled: true });
                }
              }}
              className={`flex w-full flex-col items-center gap-1.5 text-[9px] font-semibold transition ${activeTool === label ? 'text-[#62e6ff]' : 'text-white/50 hover:text-white'}`}
            >
              <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${activeTool === label ? 'bg-[#62e6ff]/10 ring-1 ring-[#62e6ff]/20' : ''}`}><span className="material-symbols-outlined text-[20px]">{icon}</span></span>
              <span>{label}</span>
              {label === 'Sous-titres' ? <span className="text-[8px] text-white/30">{captionsVisible ? 'actifs' : 'masqués'}</span> : null}
            </button>
          ))}
          <input ref={mediaInputRef} type="file" accept="image/*,video/*" className="hidden" onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void uploadMedia(file);
            event.currentTarget.value = '';
          }} />
        </aside>
      </div>

      <section className="h-[238px] shrink-0 border-t border-[#62e6ff]/10 bg-[#09111e]">
        <div className="flex h-11 items-center justify-between border-b border-white/[0.06] px-5">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/40">Timeline multipiste</p>
          <div className="flex items-center gap-3 text-white/50">
            <span className="material-symbols-outlined text-[18px]">zoom_out</span>
            <input type="range" min="0.75" max="2.5" step="0.25" value={timelineZoom} onChange={(event) => setTimelineZoom(Number(event.target.value))} className="w-24 accent-[#ff6b4a]" />
            <span className="material-symbols-outlined text-[18px]">zoom_in</span>
          </div>
        </div>
        <div className="grid h-[195px] grid-cols-[92px_1fr]">
          <div className="border-r border-white/[0.06] px-3 pt-8">
            <button type="button" onClick={() => mediaInputRef.current?.click()} title="Ajouter une image ou une vidéo" className="flex h-12 w-full items-center justify-center rounded-lg border border-dashed border-[#62e6ff]/25 text-2xl text-[#62e6ff] hover:bg-[#62e6ff]/5">＋</button>
          </div>
          <div className="custom-scrollbar overflow-x-auto overflow-y-hidden px-3 pt-2">
            <div className="relative min-w-full" style={{ width: `${Math.max(100, timelineZoom * 100)}%` }} data-editor-timeline>
              <div className="relative h-7 border-b border-white/[0.05] text-[9px] text-white/35">
                {[0, 0.25, 0.5, 0.75, 1].map((ratio) => <span key={ratio} className="absolute top-1" style={{ left: `${ratio * 100}%` }}>{Math.round(duration * ratio)}s</span>)}
              </div>
              <div className="relative mt-2 h-12 overflow-hidden rounded-md border border-white/[0.1] bg-[#15171a]" onPointerDown={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                seek(((event.clientX - rect.left) / rect.width) * duration);
              }}>
                <video src={`${sourceUrl}#t=${clip.start}`} muted className="pointer-events-none h-full w-full object-cover opacity-75" />
                <span className="absolute left-2 top-1 rounded bg-[#070b14]/80 px-2 text-[9px]">Source</span>
              </div>
              {composition.items.map((item, index) => (
                <div key={item.id} className="relative mt-1 h-7 rounded bg-white/[0.025]">
                  <button
                    type="button"
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      setSelectedId(item.id);
                      setDragState({
                        id: item.id,
                        mode: 'timeline',
                        pointerX: event.clientX,
                        pointerY: event.clientY,
                        x: item.x,
                        y: item.y,
                        width: item.width,
                      height: item.height,
                      start: item.start,
                      fontSize: 0,
                    });
                    }}
                    className="absolute inset-y-0 overflow-hidden rounded px-2 text-left text-[9px] font-bold text-white shadow"
                    style={{
                      left: `${(item.start / duration) * 100}%`,
                      width: `${Math.max(2, (item.duration / duration) * 100)}%`,
                      background: itemColor(item),
                      top: index ? 0 : undefined,
                    }}
                  >
                    {item.name}
                  </button>
                </div>
              ))}
              <div className="mt-1 flex h-28 items-center gap-[2px] overflow-hidden rounded bg-white/[0.025] px-1 opacity-70">
                {WAVEFORM.map((height, index) => <span key={index} className="w-[3px] shrink-0 rounded-full bg-white/28" style={{ height }} />)}
              </div>
              <button
                type="button"
                aria-label="Tête de lecture"
                className="absolute bottom-0 top-0 z-50 w-px bg-[#ff6b4a]"
                style={{ left: `${(playhead / duration) * 100}%` }}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <span className="absolute -left-1.5 top-0 h-3 w-3 rounded-sm bg-[#ff6b4a]" />
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
