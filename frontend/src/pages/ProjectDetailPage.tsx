import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { artifactUrl, fetchComposition, fetchJob, fetchTranscript, jobLogUrl, retryJob } from '../api';
import { captionAtTime, normalizeCaptions } from '../captions';
import { CaptionOverlay } from '../components/CaptionOverlay';
import { useAppOutlet } from '../context/AppOutletContext';
import type { ClipArtifact, ClipComposition, JobRecord, TranscriptSegment } from '../types';
import { formatSeconds } from '../utils/format';
import { jobProgress } from '../utils/progress';

function scoreFor(job: JobRecord, clip: ClipArtifact) {
  const highlight = job.highlights.find((entry) => Math.abs(entry.start - clip.start) < 0.5);
  if (highlight?.score == null) return null;
  const raw = highlight.score;
  return Math.max(0, Math.min(100, Math.round(raw <= 1 ? raw * 100 : raw)));
}

function ClipPreview({
  job,
  clip,
  composition,
  segments,
}: {
  job: JobRecord;
  clip: ClipArtifact;
  composition?: ClipComposition;
  segments: TranscriptSegment[];
}) {
  const source = job.source_video_url || clip.output_url;
  const captions = normalizeCaptions(composition?.captions);
  const caption = captionAtTime(segments, clip.start + 0.1) || clip.transcript_excerpt.split(/\s+/).slice(0, 10).join(' ');
  return (
    <div className="relative mx-auto aspect-[9/16] w-full overflow-hidden bg-[#15171a]" style={{ containerType: 'size' }}>
      {source ? (
        <video
          src={`${artifactUrl(source)}#t=${job.source_video_url ? clip.start + 0.1 : 0.1}`}
          muted
          playsInline
          preload="metadata"
          className="h-full w-full object-cover"
          style={{ objectPosition: `${clip.crop_center_x * 100}% ${clip.crop_center_y * 100}%` }}
        />
      ) : null}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[24%] bg-[linear-gradient(180deg,rgba(15,16,18,.72),rgba(15,16,18,.3))] backdrop-blur-xl" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[19%] bg-[linear-gradient(0deg,rgba(15,16,18,.68),rgba(15,16,18,.2))] backdrop-blur-xl" />
      {captions.enabled && caption ? (
        <div
          className="pointer-events-none absolute z-10"
          style={{
            left: `${captions.x * 100}%`,
            top: `${captions.y * 100}%`,
            width: `${captions.width * 100}%`,
            height: `${captions.height * 100}%`,
          }}
        >
          <CaptionOverlay text={caption} settings={captions} />
        </div>
      ) : null}
      <span className="absolute right-2 top-2 rounded-md bg-[#25272b]/90 px-2 py-1 text-[10px] font-bold text-white">
        00:00&nbsp; {formatSeconds(clip.duration)}
      </span>
    </div>
  );
}

export function ProjectDetailPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const navigate = useNavigate();
  const { refreshJobs } = useAppOutlet();
  const [job, setJob] = useState<JobRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<ClipArtifact | null>(null);
  const [query, setQuery] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState('');
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [compositions, setCompositions] = useState<Record<number, ClipComposition>>({});
  const [previewTime, setPreviewTime] = useState(0);
  const jobStatus = job?.status;
  const clipIndexes = job?.clips.map((clip) => clip.clip_index).join(',') ?? '';

  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    fetchJob(jobId)
      .then((record) => { if (!cancelled) setJob(record); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [jobId]);

  useEffect(() => {
    if (!jobId) return;
    fetchTranscript(jobId)
      .then((transcript) => setSegments(transcript.segments ?? []))
      .catch(() => setSegments([]));
  }, [jobId]);

  useEffect(() => {
    if (!jobId || !clipIndexes) return;
    Promise.all(
      clipIndexes.split(',').map((value) => {
        const clipIndex = Number(value);
        return fetchComposition(jobId, clipIndex)
          .then((composition) => [clipIndex, { ...composition, captions: normalizeCaptions(composition.captions) }] as const)
          .catch(() => null);
      }),
    ).then((entries) => {
      const next: Record<number, ClipComposition> = {};
      entries.forEach((entry) => {
        if (entry) next[entry[0]] = entry[1];
      });
      setCompositions(next);
    });
  }, [clipIndexes, jobId]);

  useEffect(() => {
    if (!jobId || !jobStatus || !['queued', 'running'].includes(jobStatus)) return;
    const timer = window.setInterval(() => {
      fetchJob(jobId).then((record) => {
        setJob(record);
        if (record.status === 'completed' || record.status === 'failed') void refreshJobs();
      }).catch(() => {});
    }, 1800);
    return () => window.clearInterval(timer);
  }, [jobId, jobStatus, refreshJobs]);

  const clips = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return job?.clips ?? [];
    return (job?.clips ?? []).filter((clip) => `${clip.title} ${clip.reason} ${clip.transcript_excerpt}`.toLowerCase().includes(normalized));
  }, [job?.clips, query]);

  if (loading) return <div className="flex flex-1 items-center justify-center bg-[#08090b] text-white/45">Chargement du projet…</div>;
  if (!job) return <div className="flex flex-1 items-center justify-center bg-[#08090b] text-white/45">Projet introuvable.</div>;

  return (
    <div className="min-h-0 flex-1 overflow-auto bg-[#070b14] pb-16">
      <div className="sticky top-14 z-30 flex h-16 items-center justify-between border-b border-white/[0.07] bg-[#070b14]/95 px-6 backdrop-blur">
        <div className="flex min-w-0 items-center gap-4">
          <Link to="/projets" className="material-symbols-outlined text-[20px] text-white/55">arrow_back</Link>
          <span className="material-symbols-outlined text-[18px] text-white/40">smart_display</span>
          <h1 className="max-w-[430px] truncate text-[13px] font-semibold text-white/65">{job.source_label}</h1>
        </div>
        <div className="relative hidden w-[500px] md:block">
          <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-white/35">search</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechercher des mots-clés ou des moments…" className="h-10 w-full rounded-lg border border-white/[0.08] bg-white/[0.055] pl-10 pr-4 text-[12px] text-white outline-none placeholder:text-white/30 focus:border-white/20" />
        </div>
      </div>

      <div className="px-5 py-5 md:px-8">
        <div className="mb-7">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#62e6ff]">Sélection automatique</p>
          <h2 className="mt-2 text-[24px] font-extrabold tracking-tight text-white">Passages retenus</h2>
        </div>
        <p className="mb-7 text-[13px] font-semibold text-white/65">
          Moments captivants détectés dans cette vidéo <span className="text-white/35">({clips.length})</span>
        </p>

        {job.status === 'failed' && !clips.length ? (
          <div className="mx-auto flex min-h-[420px] max-w-2xl flex-col items-center justify-center text-center">
            <span className="material-symbols-outlined text-4xl text-[#ff6b4a]">error</span>
            <h2 className="mt-4 text-[18px] font-bold text-white">Le traitement a échoué</h2>
            <p className="mt-3 max-w-xl text-[12px] leading-5 text-white/48">{job.error || 'Erreur inconnue.'}</p>
            {retryError ? <p className="mt-3 text-[12px] text-red-300">{retryError}</p> : null}
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                disabled={retrying}
                onClick={() => {
                  setRetrying(true);
                  setRetryError('');
                  retryJob(job.id)
                    .then((record) => {
                      setJob(record);
                      void refreshJobs();
                    })
                    .catch((error: unknown) => setRetryError(error instanceof Error ? error.message : 'Relance impossible.'))
                    .finally(() => setRetrying(false));
                }}
                className="rounded-full bg-[#ff6b4a] px-5 py-2.5 text-[12px] font-bold text-[#070b14] disabled:opacity-50"
              >
                {retrying ? 'Relance…' : 'Relancer le traitement'}
              </button>
              <a href={jobLogUrl(job.id)} target="_blank" rel="noreferrer" className="rounded-full border border-white/15 px-5 py-2.5 text-[12px] font-semibold text-white/70">
                Ouvrir le journal
              </a>
            </div>
          </div>
        ) : job.status === 'running' && !clips.length ? (
          <div className="mx-auto flex min-h-[420px] max-w-lg flex-col items-center justify-center gap-4 text-center">
            <strong className="font-headline text-6xl font-black text-[#62e6ff]">{jobProgress(job)}%</strong>
            <div>
              <h2 className="text-[16px] font-bold text-white">Analyse et découpage en cours</h2>
              <p className="mt-1 text-[12px] text-white/40">{job.steps.find((step) => step.status === 'running')?.message ?? 'Préparation du traitement.'}</p>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/[0.07]">
              <div className="h-full rounded-full bg-[#ff6b4a] transition-[width] duration-500" style={{ width: `${jobProgress(job)}%` }} />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(145px,180px))] justify-start gap-x-5 gap-y-9">
            {clips.map((clip) => {
              const score = scoreFor(job, clip);
              return (
                <article key={clip.clip_index} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(clip);
                      setPreviewTime(clip.start);
                    }}
                    className="block w-full overflow-hidden rounded-sm text-left transition hover:brightness-110"
                  >
                    <ClipPreview job={job} clip={clip} composition={compositions[clip.clip_index]} segments={segments} />
                  </button>
                  <div className="mt-3 flex items-center justify-between">
                    {score != null ? <strong className="text-[22px] font-black leading-none text-[#ff7c60]">{score}</strong> : <span className="text-[9px] font-bold uppercase tracking-[0.15em] text-white/30">Clip {clip.clip_index}</span>}
                    <div className="flex gap-3 text-white/55">
                      {clip.output_url ? <a href={artifactUrl(clip.output_url)} download title="Télécharger"><span className="material-symbols-outlined text-[19px]">download</span></a> : null}
                      <button type="button" title="Éditer" onClick={() => navigate(`/editor/${job.id}/${clip.clip_index}`)}><span className="material-symbols-outlined text-[19px]">content_cut</span></button>
                    </div>
                  </div>
                  <h2 className="mt-2 line-clamp-2 text-[12px] font-bold leading-4 text-white">{clip.title}</h2>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {selected ? (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/82 p-4 backdrop-blur-sm">
          <button type="button" className="absolute inset-0" aria-label="Fermer" onClick={() => setSelected(null)} />
          <div className="relative z-[1] grid w-full max-w-[1050px] grid-cols-[300px_1fr] overflow-hidden rounded-[28px] border border-[#62e6ff]/15 bg-[#0b1220] shadow-[0_34px_140px_rgba(0,0,0,.75)]">
            <div className="relative aspect-[9/16] max-h-[640px] bg-black" style={{ containerType: 'size' }}>
              {job.source_video_url || selected.output_url ? (
                <video
                  key={`${selected.clip_index}-${selected.start}`}
                  src={artifactUrl(job.source_video_url || selected.output_url || '')}
                  controls
                  playsInline
                  className="h-full w-full object-cover"
                  style={{ objectPosition: `${selected.crop_center_x * 100}% ${selected.crop_center_y * 100}%` }}
                  onLoadedMetadata={(event) => {
                    if (job.source_video_url) event.currentTarget.currentTime = selected.start;
                  }}
                  onTimeUpdate={(event) => {
                    const current = job.source_video_url ? event.currentTarget.currentTime : selected.start + event.currentTarget.currentTime;
                    setPreviewTime(current);
                    if (job.source_video_url && current >= selected.end) {
                      event.currentTarget.pause();
                      event.currentTarget.currentTime = selected.start;
                    }
                  }}
                />
              ) : (
                <div className="flex h-[520px] items-center justify-center text-[12px] text-white/35">Aperçu indisponible</div>
              )}
              {(() => {
                const captions = normalizeCaptions(compositions[selected.clip_index]?.captions);
                const text = captionAtTime(segments, previewTime) || selected.transcript_excerpt.split(/\s+/).slice(0, 10).join(' ');
                return captions.enabled && text ? (
                  <div
                    className="pointer-events-none absolute z-10"
                    style={{
                      left: `${captions.x * 100}%`,
                      top: `${captions.y * 100}%`,
                      width: `${captions.width * 100}%`,
                      height: `${captions.height * 100}%`,
                    }}
                  >
                    <CaptionOverlay text={text} settings={captions} />
                  </div>
                ) : null;
              })()}
            </div>
            <div className="min-w-0 p-7">
              <h2 className="border-b border-white/[0.08] pb-5 text-[17px] font-bold text-white">#{selected.clip_index}&nbsp; {selected.title}</h2>
              <div className={`mt-6 grid gap-7 ${scoreFor(job, selected) != null ? 'grid-cols-[100px_1fr]' : 'grid-cols-1'}`}>
                {scoreFor(job, selected) != null ? (
                  <div className="rounded-2xl bg-[#ff6b4a] p-4 text-[#070b14]">
                    <span className="text-[9px] font-bold uppercase tracking-[0.15em]">Score</span>
                    <strong className="mt-2 block text-4xl font-black">{scoreFor(job, selected)}</strong>
                  </div>
                ) : null}
                <div>
                  <h3 className="text-[13px] font-semibold text-white/70">Pourquoi ce passage</h3>
                  <p className="mt-6 text-[14px] leading-6 text-white/62">
                    [{formatSeconds(selected.start)}–{formatSeconds(selected.end)}]<br />
                    {selected.reason || 'Motif non fourni par le moteur de sélection.'}
                  </p>
                  <p className="mt-5 text-[13px] leading-6 text-white/48">{selected.transcript_excerpt}</p>
                </div>
              </div>
              <div className="mt-8 flex gap-3 border-t border-white/[0.08] pt-5">
                <button type="button" onClick={() => navigate(`/editor/${job.id}/${selected.clip_index}`)} className="flex items-center gap-2 rounded-full bg-[#ff6b4a] px-5 py-2.5 text-[12px] font-bold text-[#070b14]">
                  <span className="material-symbols-outlined text-[18px]">content_cut</span> Ouvrir dans l’éditeur
                </button>
                {selected.output_url ? (
                  <a href={artifactUrl(selected.output_url)} download className="flex items-center gap-2 rounded-full border border-white/15 px-5 py-2.5 text-[12px] font-semibold text-white/70">
                    <span className="material-symbols-outlined text-[18px]">download</span> Télécharger
                  </a>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
