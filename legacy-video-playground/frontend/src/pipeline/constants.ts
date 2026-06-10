import type { JobStep } from '../types';

export const PIPELINE_PHASES: { id: string; label: string; stepNames: string[] }[] = [
  { id: 'src', label: 'Source', stepNames: ['download_video', 'ingest_upload'] },
  { id: 'aud', label: 'Audio', stepNames: ['extract_audio'] },
  { id: 'tr', label: 'Transcription', stepNames: ['transcription'] },
  { id: 'hi', label: 'AI & highlights', stepNames: ['highlight_analysis'] },
  { id: 'ex', label: 'Export', stepNames: ['cut_clips'] },
];

export function phaseStatus(
  steps: JobStep[] | undefined,
  names: string[],
): 'idle' | 'pending' | 'running' | 'done' | 'fail' {
  if (!steps?.length) return 'idle';
  const subset = steps.filter((s) => names.includes(s.name));
  if (!subset.length) return 'idle';
  if (subset.some((s) => s.status === 'failed')) return 'fail';
  if (subset.some((s) => s.status === 'running')) return 'running';
  if (subset.every((s) => s.status === 'completed')) return 'done';
  return 'pending';
}
