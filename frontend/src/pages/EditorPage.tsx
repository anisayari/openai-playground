import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ClipEditor } from '../ClipEditor';
import { fetchJob } from '../api';
import { useAppOutlet } from '../context/AppOutletContext';
import type { JobRecord } from '../types';

export function EditorPage() {
  const { jobId, clipIndex: clipIndexParam } = useParams<{ jobId: string; clipIndex: string }>();
  const navigate = useNavigate();
  const { refreshJobs } = useAppOutlet();
  const [job, setJob] = useState<JobRecord | null>(null);
  const [loading, setLoading] = useState(true);

  const parsed = clipIndexParam ? Number.parseInt(clipIndexParam, 10) : 1;
  const clipIndex = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;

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

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center px-4 py-12 text-[13px] text-on-surface-variant">
        Chargement de l’éditeur…
      </div>
    );
  }

  if (!job || !jobId) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-12">
        <p className="text-[13px] text-on-surface-variant">Job introuvable.</p>
        <button type="button" className="text-[12px] font-semibold text-primary underline" onClick={() => navigate('/projets')}>
          Retour aux projets
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto px-3 py-2 md:px-4 md:py-3">
      <ClipEditor
        job={job}
        clipIndex={clipIndex}
        onJobUpdated={(j) => {
          setJob(j);
          void refreshJobs();
        }}
        onCancel={() => navigate(jobId ? `/projets/${jobId}` : '/projets')}
      />
    </div>
  );
}
