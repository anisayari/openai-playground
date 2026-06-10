import type { JobRecord } from '../types';

export function jobProgress(job: JobRecord | null | undefined) {
  if (!job) return 0;
  if (job.status === 'completed') return 100;
  return Math.max(0, Math.min(99, Math.round(job.progress_percent ?? 0)));
}
