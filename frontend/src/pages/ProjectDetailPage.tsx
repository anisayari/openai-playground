import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ClipsList } from '../components/ClipsList';
import { artifactUrl, fetchJob } from '../api';
import { useAppOutlet } from '../context/AppOutletContext';
import type { JobRecord } from '../types';
import { formatBytes, formatPipelineDuration, formatSeconds, formatShortDate } from '../utils/format';

function sourceOriginLabel(job: JobRecord) {
  return job.source_type === 'youtube' ? 'YouTube' : 'Fichier local';
}

export function ProjectDetailPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const navigate = useNavigate();
  const { refreshJobs } = useAppOutlet();
  const [job, setJob] = useState<JobRecord | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    setLoading(true);
    fetchJob(jobId)
      .then((j) => {
        if (!cancelled) setJob(j);
      })
      .catch(() => {
        if (!cancelled) setJob(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  useEffect(() => {
    if (!jobId || !job || (job.status !== 'running' && job.status !== 'queued')) return;
    const t = window.setInterval(() => {
      fetchJob(jobId)
        .then((j) => {
          setJob(j);
          if (j.status === 'completed' || j.status === 'failed') {
            void refreshJobs();
          }
        })
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(t);
  }, [jobId, job?.status, refreshJobs]);

  const clips = job?.clips ?? [];

  const openEditor = (id: string, clipIdx: number) => {
    navigate(`/editor/${id}/${clipIdx}`);
  };

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center px-4 py-12 text-[13px] text-on-surface-variant">
        Chargement…
      </div>
    );
  }

  if (!job) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-12">
        <p className="text-[13px] text-on-surface-variant">Projet introuvable.</p>
        <Link to="/projets" className="text-[12px] font-semibold text-primary underline">
          Retour aux projets
        </Link>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col justify-between gap-2 border-b border-outline-variant/10 px-3 py-2 md:flex-row md:items-center md:px-4">
        <div className="min-w-0">
          <nav className="mb-0.5 flex items-center gap-1 text-[10px] font-medium text-on-surface-variant">
            <Link to="/projets" className="hover:text-primary">
              Projets
            </Link>
            <span className="material-symbols-outlined text-[12px] opacity-70">chevron_right</span>
            <span className="truncate text-on-surface">{job.source_label}</span>
          </nav>
          <h1 className="font-headline text-[15px] font-extrabold text-on-surface md:text-[16px]">Détail</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => job && clips[0] && openEditor(job.id, clips[0].clip_index)}
            disabled={!clips.length}
            className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-[12px] font-bold text-on-primary transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[18px]">movie_edit</span>
            Éditeur
          </button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 px-3 py-3 md:grid-cols-12 md:gap-4 md:px-4 md:pb-4">
        <div className="flex min-h-0 flex-col gap-3 md:col-span-8">
          <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border border-outline-variant/15 bg-black">
            {job.source_video_url ? (
              <video
                className="max-h-[min(52vh,480px)] w-full object-contain"
                src={artifactUrl(job.source_video_url)}
                preload="metadata"
                controls
                playsInline
              />
            ) : (
              <div className="flex h-40 min-h-[160px] flex-col items-center justify-center gap-2 text-[12px] text-on-surface-variant">
                {job.thumbnail_url ? (
                  <img src={job.thumbnail_url} alt="" className="max-h-48 w-auto rounded object-contain" />
                ) : null}
                <span>{job.status === 'running' ? 'Téléchargement / traitement…' : 'Aucune vidéo locale encore'}</span>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-outline-variant/10 bg-surface-container-lowest p-3 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-headline text-[14px] font-bold leading-snug text-on-surface">{job.source_label}</h2>
                <p className="mt-0.5 text-[11px] text-on-surface-variant">
                  {sourceOriginLabel(job)} · {formatBytes(job.source_video_meta?.size_bytes)}
                </p>
              </div>
              <span className="shrink-0 rounded bg-secondary-container px-1.5 py-0.5 text-[9px] font-bold uppercase text-on-secondary-container">
                Source
              </span>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-outline-variant/10 pt-3 text-[11px] sm:grid-cols-4">
              <div>
                <dt className="text-on-surface-variant">Créé</dt>
                <dd className="font-medium">{formatShortDate(job.created_at)}</dd>
              </div>
              <div>
                <dt className="text-on-surface-variant">Traitement</dt>
                <dd className="font-medium">{formatPipelineDuration(job.pipeline_duration_seconds ?? undefined)}</dd>
              </div>
              <div>
                <dt className="text-on-surface-variant">Durée vidéo</dt>
                <dd className="font-medium">{job.source_video_meta ? formatSeconds(job.source_video_meta.duration_seconds) : '—'}</dd>
              </div>
              <div>
                <dt className="text-on-surface-variant">Reels</dt>
                <dd className="font-medium">{clips.length}</dd>
              </div>
            </dl>
            <p className="mt-2 truncate font-mono text-[10px] text-on-surface-variant/80" title={job.id}>
              {job.id}
            </p>
          </div>
        </div>

        <div className="flex min-h-0 flex-col md:col-span-4 md:max-h-[min(100%,calc(100dvh-7rem))]">
          <ClipsList job={job} onOpenEditor={openEditor} />
        </div>
      </div>
    </div>
  );
}
