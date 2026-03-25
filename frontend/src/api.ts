import type { ClipArtifact, HealthReport, JobPatch, JobRecord, ProviderDescriptor } from './types';

export const API_BASE = import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8000';

export async function fetchProviders(): Promise<ProviderDescriptor[]> {
  const response = await fetch(`${API_BASE}/api/providers`);
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

export async function fetchBackendHealth(): Promise<{ status: string }> {
  const response = await fetch(`${API_BASE}/health`);
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

export async function fetchHealthReport(): Promise<HealthReport> {
  const response = await fetch(`${API_BASE}/api/health/report`);
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

export async function fetchJobs(): Promise<JobRecord[]> {
  const response = await fetch(`${API_BASE}/api/jobs`);
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

export async function fetchJob(jobId: string): Promise<JobRecord> {
  const response = await fetch(`${API_BASE}/api/jobs/${jobId}`);
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

export async function fetchTranscript(jobId: string): Promise<{ segments: { start: number; end: number; text: string }[] }> {
  const response = await fetch(`${API_BASE}/api/jobs/${jobId}/transcript`);
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

export async function patchJobClips(jobId: string, clips: JobPatch['clips']): Promise<JobRecord> {
  const response = await fetch(`${API_BASE}/api/jobs/${jobId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clips } satisfies JobPatch),
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

export async function enqueueClipRender(jobId: string, clipIndex: number): Promise<void> {
  const response = await fetch(`${API_BASE}/api/jobs/${jobId}/clips/${clipIndex}/render`, {
    method: 'POST',
  });
  if (!response.ok) throw new Error(await response.text());
}

export async function submitYoutube(body: Record<string, unknown>) {
  const response = await fetch(`${API_BASE}/api/jobs/youtube`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

export async function submitUpload(form: FormData) {
  const response = await fetch(`${API_BASE}/api/jobs/upload`, {
    method: 'POST',
    body: form,
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

export function artifactUrl(path: string) {
  return path.startsWith('http') ? path : `${API_BASE}${path}`;
}

export function pickClip(job: JobRecord | null, clipIndex: number): ClipArtifact | null {
  if (!job?.clips?.length) return null;
  return job.clips.find((c) => c.clip_index === clipIndex) ?? null;
}
