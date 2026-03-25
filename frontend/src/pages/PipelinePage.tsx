import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PipelineForm } from '../components/PipelineForm';
import { PIPELINE_PHASES, phaseStatus } from '../pipeline/constants';
import { API_BASE, fetchJob, fetchProviders } from '../api';
import { useAppOutlet } from '../context/AppOutletContext';
import type { JobRecord, JobStatus, ProviderDescriptor } from '../types';

export function PipelinePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const jobId = searchParams.get('job') ?? '';
  const { refreshJobs } = useAppOutlet();

  const [providers, setProviders] = useState<ProviderDescriptor[]>([]);
  const [job, setJob] = useState<JobRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchProviders()
      .then(setProviders)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Providers'));
  }, []);

  useEffect(() => {
    if (!jobId) {
      setJob(null);
      return;
    }
    fetchJob(jobId)
      .then(setJob)
      .catch(() => {});
  }, [jobId]);

  useEffect(() => {
    if (!jobId) return;
    const interval = window.setInterval(() => {
      fetch(`${API_BASE}/api/jobs/${jobId}`)
        .then((r) => r.json())
        .then((data: JobRecord) => {
          setJob(data);
          if (data.status === 'completed' || data.status === 'failed') {
            setBusy(false);
            window.clearInterval(interval);
            void refreshJobs();
          }
        })
        .catch(() => window.clearInterval(interval));
    }, 2000);
    return () => window.clearInterval(interval);
  }, [jobId, refreshJobs]);

  const onJobCreated = (id: string) => {
    setBusy(true);
    setSearchParams({ job: id });
    fetchJob(id)
      .then(setJob)
      .catch(() => {});
    void refreshJobs();
  };

  const statusTone: JobStatus | 'idle' = job?.status ?? 'idle';

  return (
    <>
      <div className="shrink-0 border-b border-outline-variant/10 bg-surface-container-low/40">
        <div className="px-3 py-2 md:px-4">
          <div className="flex flex-wrap gap-1.5">
            {PIPELINE_PHASES.map((ph) => {
              const st = phaseStatus(job?.steps, ph.stepNames);
              return (
                <div key={ph.id} className="flex min-w-[72px] flex-1 flex-col gap-0.5">
                  <span className="text-[9px] font-bold uppercase tracking-wide text-on-surface-variant">{ph.label}</span>
                  <div className="h-1 overflow-hidden rounded-full bg-surface-container-highest">
                    <div
                      className={`h-full rounded-full transition-all ${
                        st === 'done'
                          ? 'w-full bg-primary'
                          : st === 'running'
                            ? 'w-2/3 animate-pulse bg-primary-container'
                            : st === 'fail'
                              ? 'w-full bg-error'
                              : 'w-1/4 bg-outline-variant'
                      }`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex items-center gap-1.5 text-[11px] text-on-surface-variant">
            <span
              className={`h-2 w-2 rounded-full ${
                statusTone === 'idle'
                  ? 'bg-outline-variant'
                  : statusTone === 'running'
                    ? 'bg-primary'
                    : statusTone === 'completed'
                      ? 'bg-primary-container'
                      : 'bg-error'
              }`}
            />
            <span className="truncate">{job ? `${job.source_label} · ${job.id}` : 'Aucun job actif'}</span>
          </div>
        </div>
      </div>

      {error ? (
        <div className="mx-3 mt-2 rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-[12px] text-error md:mx-4">{error}</div>
      ) : null}

      <PipelineForm
        providers={providers}
        onJobCreated={onJobCreated}
        onError={setError}
        busy={busy}
        setBusy={setBusy}
        activeJob={job}
      />
    </>
  );
}
