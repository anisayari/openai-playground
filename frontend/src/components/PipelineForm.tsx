import { useMemo, useState, type FormEvent } from 'react';
import { artifactUrl, submitUpload, submitYoutube } from '../api';
import type { HighlightProvider, JobRecord, ProviderDescriptor, TranscriptProvider } from '../types';

export function PipelineForm(props: {
  providers: ProviderDescriptor[];
  onJobCreated: (id: string) => void;
  onError: (msg: string) => void;
  busy: boolean;
  setBusy: (v: boolean) => void;
  activeJob: JobRecord | null;
}) {
  const { providers, onJobCreated, onError, busy, setBusy, activeJob } = props;
  const [sourceType, setSourceType] = useState<'youtube' | 'upload'>('youtube');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [transcriptProviders] = useState<TranscriptProvider[]>(['openai']);
  const [highlightProvider, setHighlightProvider] = useState<HighlightProvider>('heuristic');
  const [highlightModel, setHighlightModel] = useState('');
  const [clipCount, setClipCount] = useState(5);
  const [minClipSeconds, setMinClipSeconds] = useState(15);
  const [maxClipSeconds, setMaxClipSeconds] = useState(60);
  const [subs, setSubs] = useState(true);
  const [smartCrop, setSmartCrop] = useState(false);
  const [silence, setSilence] = useState(true);

  const transcriptOption = useMemo(
    () => providers.find((p) => p.kind === 'transcript' && p.id === 'openai'),
    [providers],
  );
  const highlightOptions = useMemo(() => providers.filter((p) => p.kind === 'highlight'), [providers]);

  const canSubmit =
    !busy &&
    Boolean(transcriptOption?.available) &&
    (sourceType === 'youtube' ? Boolean(youtubeUrl.trim()) : Boolean(uploadFile));

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    onError('');
    try {
      const created =
        sourceType === 'youtube'
          ? await submitYoutube({
              url: youtubeUrl,
              transcript_providers: transcriptProviders,
              highlight_provider: highlightProvider,
              highlight_model: highlightModel || null,
              clip_count: clipCount,
              min_clip_seconds: minClipSeconds,
              max_clip_seconds: maxClipSeconds,
            })
          : await submitUpload((() => {
              if (!uploadFile) throw new Error('Choisis un fichier vidéo.');
              const form = new FormData();
              form.append('file', uploadFile);
              form.append('transcript_providers', transcriptProviders.join(','));
              form.append('highlight_provider', highlightProvider);
              form.append('highlight_model', highlightModel);
              form.append('clip_count', String(clipCount));
              form.append('min_clip_seconds', String(minClipSeconds));
              form.append('max_clip_seconds', String(maxClipSeconds));
              return form;
            })());
      onJobCreated(created.job_id);
    } catch (err: unknown) {
      setBusy(false);
      onError(err instanceof Error ? err.message : 'Erreur inconnue.');
    }
  };

  const pasteUrl = async () => {
    try {
      const t = await navigator.clipboard.readText();
      setYoutubeUrl(t);
    } catch {
      /* ignore */
    }
  };

  return (
    <form className="flex w-full flex-1 flex-col px-3 py-3 md:px-4 md:py-4" onSubmit={onSubmit}>
      <div className="mb-4 w-full border-b border-outline-variant/10 pb-3">
        <h2 className="font-headline text-lg font-extrabold tracking-tight text-on-surface md:text-xl">Créer un projet</h2>
        <p className="mt-0.5 text-[12px] text-on-surface-variant">Source, transcription, highlights et export local.</p>
      </div>

      <div className="grid w-full grid-cols-1 gap-3 lg:grid-cols-12 lg:gap-4">
        <div className="space-y-3 lg:col-span-7">
          <div className="rounded-lg border border-outline-variant/10 bg-surface-container-lowest p-4 shadow-sm">
            <label className="mb-2 block text-[12px] font-semibold uppercase tracking-wide text-on-surface">Source</label>
            <div className="relative group">
              <input
                className="w-full rounded-md border border-transparent bg-surface-container-low px-3 py-2.5 text-[13px] transition-all outline-none focus:border-primary/40 focus:ring-0"
                placeholder="https://www.youtube.com/watch?v=..."
                type="url"
                value={youtubeUrl}
                onChange={(e) => setYoutubeUrl(e.target.value)}
              />
              <div className="absolute right-3 top-1/2 flex -translate-y-1/2 gap-2">
                <button
                  type="button"
                  onClick={pasteUrl}
                  className="rounded-md p-2 text-on-surface-variant transition-colors hover:bg-surface-variant"
                  title="Coller"
                >
                  <span className="material-symbols-outlined text-sm">content_paste</span>
                </button>
              </div>
            </div>
            <div className="mt-3 flex justify-center rounded-md border border-dashed border-outline-variant/30 p-3 transition-colors hover:bg-surface-container-low">
              <label className="flex w-full cursor-pointer flex-col items-center text-center">
                <span className="material-symbols-outlined mb-1 text-2xl text-on-surface-variant">cloud_upload</span>
                <span className="text-[12px] font-medium text-on-surface-variant">
                  Fichier vidéo · <span className="font-semibold text-primary">Parcourir</span>
                </span>
                <span className="mt-0.5 text-[10px] text-outline">MP4, MOV</span>
                <input
                  type="file"
                  accept="video/*"
                  className="hidden"
                  onChange={(e) => {
                    setUploadFile(e.target.files?.[0] ?? null);
                    setSourceType('upload');
                  }}
                />
              </label>
            </div>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => setSourceType('youtube')}
                className={`flex-1 rounded-md py-2 text-[12px] font-semibold ${sourceType === 'youtube' ? 'bg-primary text-on-primary' : 'bg-surface-container text-on-surface-variant'}`}
              >
                YouTube
              </button>
              <button
                type="button"
                onClick={() => setSourceType('upload')}
                className={`flex-1 rounded-md py-2 text-[12px] font-semibold ${sourceType === 'upload' ? 'bg-primary text-on-primary' : 'bg-surface-container text-on-surface-variant'}`}
              >
                Fichier
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-outline-variant/10 bg-surface-container-lowest p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-2">
              <label className="text-[12px] font-semibold text-on-surface">IA · highlights</label>
              <span className="shrink-0 rounded bg-primary-container/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-on-primary-container">
                Premium
              </span>
            </div>
            <div className="relative">
              <select
                className="w-full cursor-pointer appearance-none rounded-md border border-transparent bg-surface-container-low px-3 py-2.5 text-[13px] outline-none focus:border-primary/40 focus:ring-0"
                value={highlightProvider}
                onChange={(e) => setHighlightProvider(e.target.value as HighlightProvider)}
              >
                {highlightOptions.map((p) => (
                  <option key={p.id} value={p.id} disabled={!p.available}>
                    {p.label}
                  </option>
                ))}
              </select>
              <span className="material-symbols-outlined pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-on-surface-variant">
                expand_more
              </span>
            </div>
            <label className="mt-4 block text-xs text-on-surface-variant">
              Modèle (optionnel)
              <input
                className="mt-1 w-full rounded-lg border-transparent bg-surface-container-low px-3 py-2 text-sm"
                value={highlightModel}
                onChange={(e) => setHighlightModel(e.target.value)}
                placeholder="ex. openai/gpt-4o-mini"
              />
            </label>
            <p className="mt-2 text-[11px] leading-snug text-on-surface-variant">
              {transcriptOption?.details ?? 'Whisper (OpenAI).'} Moteur de highlights selon les providers.
            </p>
          </div>
        </div>

        <div className="space-y-3 lg:col-span-5">
          <div className="rounded-lg border border-outline-variant/10 bg-surface-container-lowest p-4 shadow-sm">
            <h3 className="mb-4 font-headline text-[11px] font-bold uppercase tracking-wide text-on-surface-variant">Clips</h3>
            <div className="space-y-5">
              <div>
                <div className="mb-3 flex justify-between">
                  <label className="text-[13px] font-semibold text-on-surface">Nombre de shorts</label>
                  <span className="text-xs font-bold text-primary">{clipCount}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={12}
                  value={clipCount}
                  onChange={(e) => setClipCount(Number(e.target.value))}
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-surface-container-highest accent-[#59f3c5]"
                />
              </div>
              <div>
                <div className="mb-3 flex justify-between">
                  <label className="text-[13px] font-semibold text-on-surface">Durée minimale</label>
                  <span className="text-xs font-bold text-primary">{minClipSeconds}s</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={120}
                  value={minClipSeconds}
                  onChange={(e) => setMinClipSeconds(Number(e.target.value))}
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-surface-container-highest accent-[#59f3c5]"
                />
              </div>
              <div>
                <div className="mb-3 flex justify-between">
                  <label className="text-[13px] font-semibold text-on-surface">Durée maximale</label>
                  <span className="text-xs font-bold text-primary">{maxClipSeconds}s</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={240}
                  value={maxClipSeconds}
                  onChange={(e) => setMaxClipSeconds(Number(e.target.value))}
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-surface-container-highest accent-[#59f3c5]"
                />
              </div>
              <div className="space-y-2 border-t border-outline-variant/10 pt-3">
                <button
                  type="button"
                  onClick={() => setSubs((v) => !v)}
                  className="flex w-full items-center gap-3 text-left"
                >
                  <div
                    className={`flex h-5 w-5 items-center justify-center rounded border-2 ${subs ? 'border-primary-container bg-primary-container' : 'border-outline-variant bg-transparent'}`}
                  >
                    {subs ? (
                      <span className="material-symbols-outlined text-xs font-bold text-on-primary-container">check</span>
                    ) : null}
                  </div>
                  <span className="text-xs font-medium text-on-surface">Sous-titres automatiques</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSmartCrop((v) => !v)}
                  className="flex w-full items-center gap-3 text-left"
                >
                  <div
                    className={`flex h-5 w-5 items-center justify-center rounded border-2 ${smartCrop ? 'border-primary-container bg-primary-container' : 'border-outline-variant bg-transparent'}`}
                  >
                    {smartCrop ? (
                      <span className="material-symbols-outlined text-xs font-bold text-on-primary-container">check</span>
                    ) : null}
                  </div>
                  <span className="text-xs font-medium text-on-surface-variant">Recadrage intelligent (9:16)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSilence((v) => !v)}
                  className="flex w-full items-center gap-3 text-left"
                >
                  <div
                    className={`flex h-5 w-5 items-center justify-center rounded border-2 ${silence ? 'border-primary-container bg-primary-container' : 'border-outline-variant bg-transparent'}`}
                  >
                    {silence ? (
                      <span className="material-symbols-outlined text-xs font-bold text-on-primary-container">check</span>
                    ) : null}
                  </div>
                  <span className="text-xs font-medium text-on-surface">Suppression des silences</span>
                </button>
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-lg bg-primary shadow-sm">
            <button
              type="submit"
              disabled={!canSubmit}
              className="flex w-full items-center justify-center gap-2 px-4 py-3.5 text-on-primary transition-opacity hover:opacity-95 disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-xl" style={{ fontVariationSettings: "'FILL' 1" }}>
                bolt
              </span>
              <span className="font-headline text-[14px] font-bold uppercase tracking-wide">Lancer</span>
            </button>
          </div>

          <div className="flex items-center gap-3 rounded-lg border border-outline-variant/10 bg-surface-container-low p-3">
            <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-md bg-surface-container-highest">
              {activeJob?.source_video_url ? (
                <video
                  className="h-full w-full object-cover"
                  src={artifactUrl(activeJob.source_video_url)}
                  muted
                  playsInline
                />
              ) : null}
              {!activeJob?.source_video_url ? (
                <span className="material-symbols-outlined absolute inset-0 flex items-center justify-center text-on-surface-variant text-[22px]">
                  play_circle
                </span>
              ) : null}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11px] font-bold text-on-surface">
                {activeJob ? activeJob.source_label : 'En attente de lien…'}
              </p>
              <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-surface-container-high">
                <div
                  className="h-full bg-primary-container transition-all duration-500"
                  style={{
                    width: activeJob?.status === 'completed' ? '100%' : activeJob?.status === 'running' ? '66%' : '0%',
                  }}
                />
              </div>
            </div>
          </div>

          {activeJob?.steps?.length ? (
            <div className="rounded-lg border border-outline-variant/20 bg-surface-container-lowest p-3 shadow-sm">
              <h4 className="mb-2 font-headline text-[10px] font-bold uppercase text-on-surface-variant">Étapes</h4>
              <div className="flex max-h-36 flex-col gap-1.5 overflow-y-auto custom-scrollbar text-[11px]">
                {activeJob.steps.map((s) => (
                  <div
                    key={s.name}
                    className={`rounded-lg border px-2 py-1.5 ${s.status === 'failed' ? 'border-error/40 bg-error/5' : 'border-outline-variant/20'}`}
                  >
                    <strong className="text-on-surface">{s.name}</strong>
                    <span className="ml-2 text-on-surface-variant">{s.message}</span>
                  </div>
                ))}
              </div>
              {activeJob.error ? (
                <div className="mt-2 rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">{activeJob.error}</div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {!transcriptOption?.available ? (
        <div className="mt-3 w-full rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-[12px] text-error">
          Ajoute <code className="font-mono">OPENAI_API_KEY</code> dans le backend pour lancer le traitement.
        </div>
      ) : null}
    </form>
  );
}
