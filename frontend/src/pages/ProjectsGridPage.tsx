import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { artifactUrl } from '../api';
import { useAppOutlet } from '../context/AppOutletContext';
import type { JobRecord } from '../types';
import { formatPipelineDuration, formatShortDate } from '../utils/format';
import { jobProgress } from '../utils/progress';

function statusClass(status: JobRecord['status']) {
  switch (status) {
    case 'completed':
      return 'bg-primary-container/25 text-on-primary-container';
    case 'running':
      return 'bg-primary/15 text-primary';
    case 'failed':
      return 'bg-error/15 text-error';
    default:
      return 'bg-surface-container-high text-on-surface-variant';
  }
}

function ProjectThumb({ job }: { job: JobRecord }) {
  if (job.thumbnail_url) {
    return <img src={job.thumbnail_url} alt="" className="h-full w-full object-cover" loading="lazy" />;
  }
  if (job.source_video_url) {
    return (
      <video
        className="h-full w-full object-cover"
        src={`${artifactUrl(job.source_video_url)}#t=0.1`}
        muted
        playsInline
        preload="metadata"
      />
    );
  }
  return (
    <div className="flex h-full items-center justify-center bg-surface-container-highest text-on-surface-variant">
      <span className="material-symbols-outlined text-3xl">movie</span>
    </div>
  );
}

export function ProjectsGridPage() {
  const { search, jobs, jobsLoading, refreshJobs } = useAppOutlet();
  const [busy, setBusy] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return jobs;
    return jobs.filter((j) => j.source_label.toLowerCase().includes(q) || j.id.toLowerCase().includes(q));
  }, [jobs, search]);

  const onRefresh = () => {
    setBusy(true);
    void refreshJobs().finally(() => setBusy(false));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-outline-variant/10 px-3 py-2 md:px-4">
        <div>
          <h1 className="font-headline text-[15px] font-extrabold text-on-surface md:text-[16px]">Projets</h1>
          <p className="text-[11px] text-on-surface-variant">{filtered.length} projet(s)</p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={jobsLoading || busy}
          className="flex items-center gap-1.5 rounded-md border border-outline-variant/15 bg-surface-container-lowest px-2.5 py-1.5 text-[12px] font-semibold text-on-surface transition-colors hover:bg-surface-container disabled:opacity-50"
        >
          <span className="material-symbols-outlined text-[18px]">refresh</span>
          {jobsLoading || busy ? '…' : 'Rafraîchir'}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-3 py-3 md:px-4 md:py-3">
        {!filtered.length && !jobsLoading ? (
          <p className="text-[12px] text-on-surface-variant">Aucun projet — crée-en un depuis l’onglet Créer.</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            {filtered.map((job) => (
              <Link
                key={job.id}
                to={`/projets/${job.id}`}
                className="group flex flex-col overflow-hidden rounded-lg border border-outline-variant/15 bg-surface-container-lowest shadow-sm transition-colors hover:border-primary/40 hover:shadow-md"
              >
                <div className="relative aspect-video w-full overflow-hidden bg-black">
                  <ProjectThumb job={job} />
                  {job.status === 'running' ? (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/45">
                      <strong className="font-headline text-3xl font-black text-[#62e6ff]">{jobProgress(job)}%</strong>
                    </div>
                  ) : null}
                  <span
                    className={`absolute right-1.5 top-1.5 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${statusClass(job.status)}`}
                  >
                    {job.status}
                  </span>
                </div>
                <div className="flex min-h-0 flex-1 flex-col gap-1.5 p-2">
                  <p className="line-clamp-2 text-[11px] font-bold leading-snug text-on-surface" title={job.source_label}>
                    {job.source_type === 'youtube' ? 'YouTube' : 'Fichier'} · {job.source_label}
                  </p>
                  <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10px] text-on-surface-variant">
                    <div>
                      <dt className="text-on-surface-variant/80">Créé</dt>
                      <dd className="font-medium text-on-surface">{formatShortDate(job.created_at)}</dd>
                    </div>
                    <div>
                      <dt className="text-on-surface-variant/80">Clips</dt>
                      <dd className="font-medium text-on-surface">{job.clips?.length ?? 0}</dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-on-surface-variant/80">Durée traitement</dt>
                      <dd className="font-medium text-on-surface">{formatPipelineDuration(job.pipeline_duration_seconds ?? undefined)}</dd>
                    </div>
                  </dl>
                  <p className="truncate font-mono text-[9px] text-on-surface-variant/70">{job.id}</p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
