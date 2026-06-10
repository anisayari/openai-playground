import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PipelineForm } from '../components/PipelineForm';
import { API_BASE, fetchJob, fetchProviders } from '../api';
import { useAppOutlet } from '../context/AppOutletContext';
import type { JobRecord, ProviderDescriptor } from '../types';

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
    if (!jobId) return;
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

  return (
    <>
      {error ? (
        <div className="fixed right-5 top-20 z-[80] max-w-md rounded-lg border border-red-500/30 bg-[#2b1013] px-4 py-3 text-[12px] text-red-200 shadow-2xl">{error}</div>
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
