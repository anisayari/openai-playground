from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

TranscriptProvider = Literal["youtube", "openai", "deepgram", "assemblyai"]
HighlightProvider = Literal["openai", "heuristic", "codex_cli"]
JobStatus = Literal["queued", "running", "completed", "failed"]
SourceType = Literal["youtube", "upload"]


class TranscriptSegment(BaseModel):
    start: float
    end: float
    text: str


class TranscriptRunSummary(BaseModel):
    provider: str
    ok: bool
    elapsed_seconds: float = 0.0
    language: Optional[str] = None
    segment_count: int = 0
    character_count: int = 0
    transcript_path: Optional[str] = None
    error: Optional[str] = None


class HighlightCandidate(BaseModel):
    start: float
    end: float
    score: float = 0.0
    title: str
    reason: str
    transcript_excerpt: str = ""


class VideoMetadata(BaseModel):
    width: int
    height: int
    duration_seconds: float
    size_bytes: int


class ClipArtifact(BaseModel):
    clip_index: int
    start: float
    end: float
    duration: float
    title: str
    reason: str
    output_path: str
    output_url: str
    crop_center_x: float = 0.5
    crop_center_y: float = 0.5
    transcript_excerpt: str = ""


class JobStep(BaseModel):
    name: str
    status: Literal["pending", "running", "completed", "failed"]
    message: str = ""
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None


class JobConfig(BaseModel):
    transcript_providers: list[TranscriptProvider] = Field(default_factory=list)
    highlight_provider: HighlightProvider = "openai"
    highlight_model: Optional[str] = None
    clip_count: int = 5
    min_clip_seconds: int = 20
    max_clip_seconds: int = 55


class JobRecord(BaseModel):
    id: str
    status: JobStatus
    progress_percent: int = 0
    source_type: SourceType
    source_label: str
    created_at: datetime
    updated_at: datetime
    config: JobConfig
    steps: list[JobStep] = Field(default_factory=list)
    source_video_path: Optional[str] = None
    source_video_meta: Optional[VideoMetadata] = None
    selected_transcript_provider: Optional[str] = None
    transcription_runs: dict[str, TranscriptRunSummary] = Field(default_factory=dict)
    highlights: list[HighlightCandidate] = Field(default_factory=list)
    clips: list[ClipArtifact] = Field(default_factory=list)
    error: Optional[str] = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class YoutubeJobCreate(BaseModel):
    url: str
    transcript_providers: list[TranscriptProvider] = Field(default_factory=lambda: ["openai"])
    highlight_provider: HighlightProvider = "openai"
    highlight_model: Optional[str] = None
    clip_count: int = 5
    min_clip_seconds: int = 20
    max_clip_seconds: int = 55


class ProviderDescriptor(BaseModel):
    id: str
    label: str
    kind: Literal["transcript", "highlight"]
    available: bool
    details: str


class UploadJobResponse(BaseModel):
    job_id: str
    status: JobStatus


class ClipPatch(BaseModel):
    clip_index: int
    start: float | None = None
    end: float | None = None
    crop_center_x: float | None = None
    crop_center_y: float | None = None


class JobPatch(BaseModel):
    clips: list[ClipPatch] | None = None


class CompositionItem(BaseModel):
    id: str
    kind: Literal["image", "video", "text"]
    name: str
    asset_url: Optional[str] = None
    text: Optional[str] = None
    start: float = 0.0
    duration: float = 2.0
    x: float = 0.1
    y: float = 0.1
    width: float = 0.4
    height: float = 0.25
    z_index: int = 10
    opacity: float = 1.0
    volume: float = 0.0
    rotation: float = 0.0
    style: dict[str, Any] = Field(default_factory=dict)


class CaptionSettings(BaseModel):
    enabled: bool = True
    template: Literal["impact", "karaoke", "box", "minimal"] = "impact"
    x: float = 0.07
    y: float = 0.72
    width: float = 0.86
    height: float = 0.16
    font_size: int = 72
    color: str = "#ffffff"
    accent_color: str = "#ff6b4a"
    background_color: str = "#070b14"


class ClipComposition(BaseModel):
    version: int = 1
    job_id: str
    clip_index: int
    aspect_ratio: Literal["9:16", "1:1", "16:9"] = "9:16"
    canvas_width: int = 1080
    canvas_height: int = 1920
    background: str = "#111111"
    captions: CaptionSettings = Field(default_factory=CaptionSettings)
    items: list[CompositionItem] = Field(default_factory=list)
