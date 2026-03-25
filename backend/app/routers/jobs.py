from __future__ import annotations

import threading
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.encoders import jsonable_encoder

from app.core.config import get_settings
from app.models.schemas import JobPatch, ProviderDescriptor, UploadJobResponse, YoutubeJobCreate
from app.services.health import build_health_report
from app.services.job_store import job_store
from app.services.pipeline import render_single_clip_job, submit_upload_job, submit_youtube_job
from app.services.local_db import compute_pipeline_duration_seconds
from app.utils.fs import read_json
from app.utils.media import probe_video
from app.utils.youtube import extract_youtube_video_id, youtube_thumbnail_url

router = APIRouter(prefix="/api", tags=["jobs"])
settings = get_settings()
ALLOWED_TRANSCRIPT_PROVIDERS = {"openai"}


def _job_payload(record):
    data = jsonable_encoder(record)
    if not data.get("source_video_meta") and record.source_video_path:
        probed = probe_video(Path(record.source_video_path))
        if probed:
            data["source_video_meta"] = probed
    if record.source_video_path:
        try:
            rel = Path(record.source_video_path).relative_to(settings.jobs_dir)
            data["source_video_url"] = f"/artifacts/{rel.as_posix()}"
        except ValueError:
            data["source_video_url"] = None
    else:
        data["source_video_url"] = None

    proc = compute_pipeline_duration_seconds(record)
    if proc is not None:
        data["pipeline_duration_seconds"] = round(proc, 2)
    yid = extract_youtube_video_id(record.source_label) if record.source_type == "youtube" else None
    data["youtube_video_id"] = yid
    data["thumbnail_url"] = youtube_thumbnail_url(yid) if yid else None
    return data


@router.get("/providers", response_model=list[ProviderDescriptor])
def list_providers() -> list[ProviderDescriptor]:
    return [
        ProviderDescriptor(
            id="openai",
            label="OpenAI Whisper",
            kind="transcript",
            available=bool(settings.openai_api_key),
            details="Single transcription provider used by the pipeline.",
        ),
        ProviderDescriptor(
            id="heuristic",
            label="Heuristic",
            kind="highlight",
            available=True,
            details="Local rule-based scorer using transcript windows.",
        ),
        ProviderDescriptor(
            id="openrouter",
            label="OpenRouter",
            kind="highlight",
            available=bool(settings.openrouter_api_key),
            details="OpenAI-compatible chat completion endpoint for ranking clips.",
        ),
        ProviderDescriptor(
            id="codex_cli",
            label="Codex CLI",
            kind="highlight",
            available=True,
            details="Runs local codex exec with the selected model and a JSON schema.",
        ),
    ]


@router.get("/health/report")
def health_report():
    return build_health_report()


@router.post("/jobs/youtube", response_model=UploadJobResponse)
def create_youtube_job(payload: YoutubeJobCreate) -> UploadJobResponse:
    if not payload.transcript_providers:
        raise HTTPException(status_code=400, detail="OpenAI Whisper is required.")
    job = submit_youtube_job(payload)
    return UploadJobResponse(job_id=job.id, status=job.status)


@router.post("/jobs/upload", response_model=UploadJobResponse)
async def create_upload_job(
    file: Annotated[UploadFile, File(...)],
    transcript_providers: Annotated[str, Form(...)],
    highlight_provider: Annotated[str, Form(...)] = "heuristic",
    highlight_model: Annotated[str | None, Form()] = None,
    clip_count: Annotated[int, Form()] = 5,
    min_clip_seconds: Annotated[int, Form()] = 20,
    max_clip_seconds: Annotated[int, Form()] = 55,
) -> UploadJobResponse:
    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Empty file upload.")

    providers = [item.strip() for item in transcript_providers.split(",") if item.strip()]
    invalid = [provider for provider in providers if provider not in ALLOWED_TRANSCRIPT_PROVIDERS]
    if invalid:
        raise HTTPException(status_code=400, detail=f"Unsupported transcript providers: {', '.join(invalid)}")
    if not providers:
        raise HTTPException(status_code=400, detail="OpenAI Whisper is required.")

    job = submit_upload_job(
        file_bytes=file_bytes,
        filename=file.filename or "upload.mp4",
        transcript_providers=providers,
        highlight_provider=highlight_provider,
        highlight_model=highlight_model,
        clip_count=clip_count,
        min_clip_seconds=min_clip_seconds,
        max_clip_seconds=max_clip_seconds,
    )
    return UploadJobResponse(job_id=job.id, status=job.status)


@router.get("/jobs")
def list_jobs():
    records = job_store.list_all()
    return [_job_payload(r) for r in records]


@router.get("/jobs/{job_id}")
def get_job(job_id: str):
    record = job_store.get(job_id)
    if not record:
        raise HTTPException(status_code=404, detail="Job not found.")
    return _job_payload(record)


@router.get("/jobs/{job_id}/transcript")
def get_job_transcript(job_id: str):
    record = job_store.get(job_id)
    if not record or not record.selected_transcript_provider:
        raise HTTPException(status_code=404, detail="Transcript not available.")
    run = record.transcription_runs.get(record.selected_transcript_provider)
    if not run or not run.transcript_path:
        raise HTTPException(status_code=404, detail="Transcript file missing.")
    path = Path(run.transcript_path)
    data = read_json(path, None)
    if not data:
        raise HTTPException(status_code=404, detail="Transcript file unreadable.")
    return data


@router.patch("/jobs/{job_id}")
def patch_job(job_id: str, body: JobPatch):
    record = job_store.get(job_id)
    if not record:
        raise HTTPException(status_code=404, detail="Job not found.")
    if not body.clips:
        raise HTTPException(status_code=400, detail="Nothing to update.")

    meta = dict(record.metadata or {})
    if meta.get("clip_render", {}).get("status") == "running":
        raise HTTPException(status_code=409, detail="Un rendu clip est déjà en cours.")

    clips = list(record.clips)
    for patch in body.clips:
        idx = next((i for i, c in enumerate(clips) if c.clip_index == patch.clip_index), None)
        if idx is None:
            raise HTTPException(status_code=404, detail=f"Clip {patch.clip_index} introuvable.")
        current = clips[idx]
        next_start = patch.start if patch.start is not None else current.start
        next_end = patch.end if patch.end is not None else current.end
        if next_end <= next_start:
            raise HTTPException(status_code=400, detail="end doit être supérieur à start.")
        update = {
            "start": next_start,
            "end": next_end,
            "duration": round(next_end - next_start, 2),
        }
        if patch.crop_center_x is not None:
            update["crop_center_x"] = min(max(patch.crop_center_x, 0.0), 1.0)
        if patch.crop_center_y is not None:
            update["crop_center_y"] = min(max(patch.crop_center_y, 0.0), 1.0)
        clips[idx] = current.model_copy(
            update=update
        )
    updated = record.model_copy(update={"clips": clips})
    job_store.save(updated)
    return _job_payload(updated)


@router.post("/jobs/{job_id}/clips/{clip_index}/render")
def enqueue_clip_render(job_id: str, clip_index: int):
    record = job_store.get(job_id)
    if not record:
        raise HTTPException(status_code=404, detail="Job not found.")
    if not any(c.clip_index == clip_index for c in record.clips):
        raise HTTPException(status_code=404, detail="Clip introuvable.")

    meta = dict(record.metadata or {})
    if meta.get("clip_render", {}).get("status") == "running":
        raise HTTPException(status_code=409, detail="Un rendu est déjà en cours.")

    def _run() -> None:
        try:
            render_single_clip_job(job_id, clip_index)
        except Exception:
            pass

    threading.Thread(target=_run, daemon=True).start()
    return {"ok": True, "job_id": job_id, "clip_index": clip_index}
