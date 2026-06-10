export type JobStatus = 'queued' | 'running' | 'completed' | 'failed';

export type TranscriptProvider = 'openai';
export type HighlightProvider = 'openai' | 'heuristic' | 'codex_cli';

export type ProviderDescriptor = {
  id: string;
  label: string;
  kind: 'transcript' | 'highlight';
  available: boolean;
  details: string;
};

export type JobStep = {
  name: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  message: string;
};

export type TranscriptRunSummary = {
  provider: string;
  ok: boolean;
  elapsed_seconds: number;
  segment_count: number;
  character_count: number;
  transcript_path?: string | null;
  error?: string | null;
};

export type TranscriptSegment = {
  start: number;
  end: number;
  text: string;
};

export type VideoMetadata = {
  width: number;
  height: number;
  duration_seconds: number;
  size_bytes: number;
};

export type ClipArtifact = {
  clip_index: number;
  start: number;
  end: number;
  duration: number;
  title: string;
  reason: string;
  output_url: string;
  crop_center_x: number;
  crop_center_y: number;
  transcript_excerpt: string;
};

export type CompositionItemKind = 'image' | 'video' | 'text';

export type CaptionTemplate = 'impact' | 'karaoke' | 'box' | 'minimal';

export type CaptionSettings = {
  enabled: boolean;
  template: CaptionTemplate;
  x: number;
  y: number;
  width: number;
  height: number;
  font_size: number;
  color: string;
  accent_color: string;
  background_color: string;
};

export type CompositionItem = {
  id: string;
  kind: CompositionItemKind;
  name: string;
  asset_url?: string | null;
  text?: string | null;
  start: number;
  duration: number;
  x: number;
  y: number;
  width: number;
  height: number;
  z_index: number;
  opacity: number;
  volume: number;
  rotation: number;
  style: Record<string, string | number | boolean>;
};

export type ClipComposition = {
  version: number;
  job_id: string;
  clip_index: number;
  aspect_ratio: '9:16' | '1:1' | '16:9';
  canvas_width: number;
  canvas_height: number;
  background: string;
  captions: CaptionSettings;
  items: CompositionItem[];
};

export type HighlightCandidate = {
  start: number;
  end: number;
  score: number;
  title: string;
  reason: string;
  transcript_excerpt: string;
};

export type ClipRenderMeta = {
  clip_index?: number | null;
  status?: 'idle' | 'running' | 'completed' | 'failed';
  error?: string | null;
};

export type JobRecord = {
  id: string;
  status: JobStatus;
  progress_percent?: number;
  source_type: 'youtube' | 'upload';
  source_label: string;
  /** Durée du pipeline côté serveur (s), si les étapes ont des horodatages */
  pipeline_duration_seconds?: number | null;
  youtube_video_id?: string | null;
  /** Miniature YouTube (mqdefault) */
  thumbnail_url?: string | null;
  source_video_url?: string | null;
  source_video_meta?: VideoMetadata | null;
  selected_transcript_provider?: string | null;
  transcription_runs: Record<string, TranscriptRunSummary>;
  highlights: HighlightCandidate[];
  clips: ClipArtifact[];
  steps: JobStep[];
  error?: string | null;
  metadata?: Record<string, unknown>;
  created_at?: string;
  updated_at?: string;
};

export type ClipPatch = {
  clip_index: number;
  start?: number;
  end?: number;
  crop_center_x?: number;
  crop_center_y?: number;
};

export type JobPatch = {
  clips: ClipPatch[];
};

export type HealthStatus = 'ok' | 'warn' | 'error' | 'ready' | 'skipped';

export type HealthCheck = {
  id: string;
  label: string;
  status: HealthStatus;
  detail: string;
};

export type HealthRoute = {
  method: string;
  path: string;
  status: HealthStatus;
  detail: string;
};

export type HealthReport = {
  status: 'ok' | 'warn' | 'error';
  generated_at: string;
  summary: {
    jobs_total: number;
    jobs_with_clips: number;
    jobs_with_transcript: number;
  };
  samples: {
    job_id?: string | null;
    clip_index?: number | null;
    source_video_url?: string | null;
    youtube_url?: string | null;
    transcript_job_id?: string | null;
    has_transcript: boolean;
  };
  checks: HealthCheck[];
  routes: HealthRoute[];
};
