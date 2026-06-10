import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { artifactUrl, submitUpload, submitYoutube } from '../api';
import { useAppOutlet } from '../context/AppOutletContext';
import type { HighlightProvider, JobRecord, ProviderDescriptor, TranscriptProvider } from '../types';
import { jobProgress } from '../utils/progress';

const SUPPORTED_FEATURES = [
  ['auto_awesome', 'Détection des passages'],
  ['closed_caption', 'Transcript synchronisé'],
  ['crop_portrait', 'Recadrage vertical'],
  ['layers', 'Calques image, vidéo et texte'],
] as const;

function ProjectThumbnail({ job }: { job: JobRecord }) {
  if (job.thumbnail_url) return <img src={job.thumbnail_url} alt="" className="h-full w-full object-cover" />;
  if (job.source_video_url) {
    return <video src={`${artifactUrl(job.source_video_url)}#t=0.1`} muted preload="metadata" className="h-full w-full object-cover" />;
  }
  return <div className="h-full w-full bg-[radial-gradient(circle_at_60%_20%,#315c69,#191b20_60%)]" />;
}

export function PipelineForm(props: {
  providers: ProviderDescriptor[];
  onJobCreated: (id: string) => void;
  onError: (msg: string) => void;
  busy: boolean;
  setBusy: (v: boolean) => void;
  activeJob: JobRecord | null;
}) {
  const { providers, onJobCreated, onError, busy, setBusy, activeJob } = props;
  const { jobs } = useAppOutlet();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [sourceType, setSourceType] = useState<'youtube' | 'upload'>('youtube');
  const [transcriptProviders] = useState<TranscriptProvider[]>(['openai']);
  const [highlightProvider, setHighlightProvider] = useState<HighlightProvider>('openai');
  const [clipCount, setClipCount] = useState(5);
  const [minClipSeconds, setMinClipSeconds] = useState(15);
  const [maxClipSeconds, setMaxClipSeconds] = useState(60);

  const transcriptReady = useMemo(
    () => providers.some((provider) => provider.kind === 'transcript' && provider.id === 'openai' && provider.available),
    [providers],
  );
  const highlightOptions = useMemo(() => providers.filter((provider) => provider.kind === 'highlight'), [providers]);
  const canSubmit = !busy && transcriptReady && (sourceType === 'youtube' ? Boolean(youtubeUrl.trim()) : Boolean(uploadFile));

  const submit = async (event: FormEvent) => {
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
              highlight_model: null,
              clip_count: clipCount,
              min_clip_seconds: minClipSeconds,
              max_clip_seconds: maxClipSeconds,
            })
          : await submitUpload((() => {
              if (!uploadFile) throw new Error('Choisis une vidéo.');
              const form = new FormData();
              form.append('file', uploadFile);
              form.append('transcript_providers', transcriptProviders.join(','));
              form.append('highlight_provider', highlightProvider);
              form.append('highlight_model', '');
              form.append('clip_count', String(clipCount));
              form.append('min_clip_seconds', String(minClipSeconds));
              form.append('max_clip_seconds', String(maxClipSeconds));
              return form;
            })());
      onJobCreated(created.job_id);
    } catch (error) {
      setBusy(false);
      onError(error instanceof Error ? error.message : 'Impossible de créer le projet.');
    }
  };

  const activeStep = activeJob?.steps.find((step) => step.status === 'running') ?? activeJob?.steps.at(-1);
  const activeProgress = jobProgress(activeJob);

  return (
    <form onSubmit={submit} className="relative min-h-0 flex-1 overflow-auto bg-[#070b14] px-5 pb-16 pt-10 md:px-10">
      <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 select-none font-headline text-[clamp(110px,21vw,360px)] font-black leading-none tracking-[-0.09em] text-white/[0.035]">
        CUTLINE
      </div>

      <section className="relative z-[1] mx-auto max-w-[720px]">
        <div className="rounded-[28px] border border-[#62e6ff]/15 bg-[#0d1625]/96 p-5 shadow-[0_28px_90px_rgba(0,0,0,0.45)]">
          <div className="flex h-12 items-center gap-3 rounded-lg border border-white/[0.08] bg-white/[0.055] px-4">
            <span className="material-symbols-outlined text-[18px] text-white/45">link</span>
            <input
              value={youtubeUrl}
              onChange={(event) => {
                setYoutubeUrl(event.target.value);
                setSourceType('youtube');
              }}
              placeholder="Collez un lien YouTube"
              className="min-w-0 flex-1 border-0 bg-transparent text-[13px] text-white outline-none placeholder:text-white/35"
            />
          </div>

          {busy && activeJob ? (
            <div className="mt-4">
              <div className="flex items-center justify-between text-[12px]">
                <strong className="font-headline text-[22px] font-black text-[#62e6ff]">{activeProgress}%</strong>
                <span className="max-w-[370px] truncate text-white/45">{activeStep?.message ?? activeJob.source_label}</span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/[0.07]">
                <div className="h-full rounded-full bg-[#ff6b4a] transition-[width] duration-500" style={{ width: `${activeProgress}%` }} />
              </div>
            </div>
          ) : (
            <div className="mt-4 flex flex-wrap items-center gap-5 text-[12px] text-white/65">
              <button type="button" className="flex items-center gap-2 hover:text-white" onClick={() => fileInputRef.current?.click()}>
                <span className="material-symbols-outlined text-[17px]">upload</span>
                Choisir une vidéo locale
              </button>
              {uploadFile ? <span className="ml-auto max-w-[240px] truncate text-white">{uploadFile.name}</span> : null}
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0] ?? null;
              setUploadFile(file);
              if (file) setSourceType('upload');
            }}
          />

          <button
            type="submit"
            disabled={!canSubmit}
            className="mt-4 flex h-12 w-full items-center justify-center rounded-lg bg-[#ff6b4a] text-[14px] font-extrabold text-[#070b14] transition hover:bg-[#ff866b] disabled:cursor-not-allowed disabled:bg-white/20 disabled:text-white/40"
          >
            {busy ? `${activeProgress}%` : 'Analyser et créer les clips'}
          </button>
        </div>

        <div className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {SUPPORTED_FEATURES.map(([icon, label]) => (
            <div key={label} className="flex min-h-[90px] flex-col justify-between rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4">
              <span className="material-symbols-outlined text-[22px] text-[#62e6ff]">{icon}</span>
              <span className="text-[11px] font-semibold leading-4 text-white/65">{label}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="relative z-[1] mx-auto mt-10 max-w-[900px] rounded-[24px] border border-white/[0.08] bg-[#0d1625] p-5">
        <div className="mb-5">
          <h2 className="text-[14px] font-bold text-white">Réglages de découpe</h2>
          <p className="mt-1 text-[11px] text-white/38">Ces paramètres sont transmis au pipeline local.</p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <label className="dashboard-field">
            <span>Moteur de sélection</span>
            <select value={highlightProvider} onChange={(event) => setHighlightProvider(event.target.value as HighlightProvider)}>
              {highlightOptions.map((provider) => <option key={provider.id} value={provider.id} disabled={!provider.available}>{provider.label}{provider.available ? '' : ' · indisponible'}</option>)}
            </select>
          </label>
          <label className="dashboard-field">
            <span>Nombre de clips</span>
            <select value={clipCount} onChange={(event) => setClipCount(Number(event.target.value))}>
              {[3, 5, 8, 10, 12].map((count) => <option key={count} value={count}>{count} clips</option>)}
            </select>
          </label>
          <label className="dashboard-field">
            <span>Durée des clips</span>
            <select value={`${minClipSeconds}-${maxClipSeconds}`} onChange={(event) => {
              const [minimum, maximum] = event.target.value.split('-').map(Number);
              setMinClipSeconds(minimum);
              setMaxClipSeconds(maximum);
            }}>
              <option value="15-60">15s–60s</option>
              <option value="30-90">30s–90s</option>
              <option value="60-180">1m–3m</option>
            </select>
          </label>
        </div>
      </section>

      <section className="relative z-[1] mx-auto mt-12 max-w-[1500px]">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h2 className="text-[15px] font-bold text-white">Projets récents</h2>
            <p className="mt-1 text-[11px] text-white/35">{jobs.length} projet(s) stocké(s) localement</p>
          </div>
          <Link to="/projets" className="text-[11px] font-semibold text-[#62e6ff] hover:text-white">Voir tous les projets</Link>
        </div>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {jobs.slice(0, 8).map((job) => (
            <Link key={job.id} to={`/projets/${job.id}`} className="group min-w-0">
              <div className="relative aspect-video overflow-hidden rounded-2xl border border-white/[0.08] bg-[#16181c]">
                <ProjectThumbnail job={job} />
                <span className="absolute right-2 top-2 rounded-full bg-[#070b14]/85 px-2.5 py-1 text-[9px] font-bold text-white">{job.status === 'completed' ? 'Terminé' : job.status}</span>
                {job.status === 'running' ? (
                  <span className="absolute left-3 bottom-3 flex items-center gap-2 rounded-full bg-[#070b14]/85 px-3 py-1.5 text-[10px] font-bold text-[#62e6ff]">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#62e6ff]" /> {jobProgress(job)}%
                  </span>
                ) : null}
              </div>
              <h3 className="mt-3 truncate text-[13px] font-bold text-white group-hover:underline">{job.source_label}</h3>
              <p className="mt-1 text-[11px] text-white/40">{job.clips.length} clips · {job.source_type === 'youtube' ? 'YouTube' : 'Fichier local'}</p>
            </Link>
          ))}
          {!jobs.length ? (
            <div className="col-span-full rounded-xl border border-dashed border-white/[0.1] px-5 py-10 text-center text-[12px] text-white/40">
              Ton premier projet apparaîtra ici après l’import.
            </div>
          ) : null}
        </div>
      </section>
    </form>
  );
}
