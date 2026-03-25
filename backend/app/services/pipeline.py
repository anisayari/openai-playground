from __future__ import annotations

import sys
import threading
import time
from pathlib import Path

from app.core.config import get_settings
from app.models.schemas import (
    ClipArtifact,
    HighlightCandidate,
    JobConfig,
    JobRecord,
    JobStep,
    TranscriptSegment,
    YoutubeJobCreate,
)
from app.providers.highlights import codex_cli_highlights, heuristic_highlights, openrouter_highlights
from app.providers.transcription import (
    openai_transcription_provider,
    pick_best_transcript,
)
from app.services.job_store import job_store
from app.utils.fs import ensure_dir, now_utc, slugify
from app.utils.media import crop_geometry, probe_video
from app.utils.process import run_command

settings = get_settings()


def _limit_segments(segments: list[TranscriptSegment], max_seconds: int) -> list[TranscriptSegment]:
    if max_seconds <= 0:
        return segments

    limited: list[TranscriptSegment] = []
    for segment in segments:
        if segment.start >= max_seconds:
            break
        limited.append(
            segment.model_copy(
                update={
                    "end": min(segment.end, float(max_seconds)),
                }
            )
        )
    return [segment for segment in limited if segment.end > segment.start]


def _trim_video_to_max_seconds(video_path: Path, max_seconds: int) -> None:
    if max_seconds <= 0 or not video_path.exists():
        return

    trimmed_path = video_path.with_name(f"{video_path.stem}-trimmed{video_path.suffix}")
    run_command(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(video_path),
            "-t",
            str(max_seconds),
            "-c:v",
            "libx264",
            "-preset",
            "medium",
            "-crf",
            "20",
            "-c:a",
            "aac",
            "-movflags",
            "+faststart",
            str(trimmed_path),
        ]
    )
    trimmed_path.replace(video_path)


def submit_youtube_job(payload: YoutubeJobCreate) -> JobRecord:
    config = JobConfig(
        transcript_providers=payload.transcript_providers,
        highlight_provider=payload.highlight_provider,
        highlight_model=payload.highlight_model,
        clip_count=payload.clip_count,
        min_clip_seconds=payload.min_clip_seconds,
        max_clip_seconds=payload.max_clip_seconds,
    )
    record = job_store.create(source_type="youtube", source_label=payload.url, config=config)
    thread = threading.Thread(target=_run_youtube_pipeline, args=(record.id, payload.url), daemon=True)
    thread.start()
    return record


def submit_upload_job(
    file_bytes: bytes,
    filename: str,
    transcript_providers: list[str],
    highlight_provider: str,
    highlight_model: str | None,
    clip_count: int,
    min_clip_seconds: int,
    max_clip_seconds: int,
) -> JobRecord:
    config = JobConfig(
        transcript_providers=transcript_providers,
        highlight_provider=highlight_provider,
        highlight_model=highlight_model,
        clip_count=clip_count,
        min_clip_seconds=min_clip_seconds,
        max_clip_seconds=max_clip_seconds,
    )
    record = job_store.create(source_type="upload", source_label=filename, config=config)
    job_dir = ensure_dir(settings.jobs_dir / record.id)
    uploads_dir = ensure_dir(job_dir / "source")
    upload_path = uploads_dir / filename
    upload_path.write_bytes(file_bytes)
    updated = record.model_copy(
        update={
            "source_video_path": str(upload_path),
            "source_video_meta": probe_video(upload_path),
        }
    )
    job_store.save(updated)
    thread = threading.Thread(target=_run_local_pipeline, args=(record.id, upload_path), daemon=True)
    thread.start()
    return updated


def _run_youtube_pipeline(job_id: str, url: str) -> None:
    record = _load(job_id)
    job_dir = ensure_dir(settings.jobs_dir / job_id)
    source_dir = ensure_dir(job_dir / "source")
    video_path = source_dir / "source.mp4"

    try:
        record = _set_status(record, "running")
        record = _mark_step(record, "download_video", "running", "Downloading source video from YouTube.")

        run_command(
            [
                sys.executable,
                "-m",
                "yt_dlp",
                "-f",
                "best[height<=720]/best",
                "-o",
                str(video_path),
                url,
            ]
        )
        _trim_video_to_max_seconds(video_path, settings.source_max_seconds)
        record = _mark_step(record, "download_video", "completed", "YouTube source video downloaded.")
        record = record.model_copy(update={"source_video_path": str(video_path), "source_video_meta": probe_video(video_path)})
        job_store.save(record)

        _continue_pipeline(record, url=url)
    except Exception as exc:  # noqa: BLE001
        _fail_job(job_id, exc)


def _run_local_pipeline(job_id: str, video_path: Path) -> None:
    record = _load(job_id)
    try:
        record = _set_status(record, "running")
        record = _mark_step(record, "ingest_upload", "running", "Preparing uploaded video.")
        time.sleep(0.1)
        record = _mark_step(record, "ingest_upload", "completed", "Uploaded video is ready.")
        _continue_pipeline(record, url=None)
    except Exception as exc:  # noqa: BLE001
        _fail_job(job_id, exc)


def _continue_pipeline(record: JobRecord, url: str | None) -> None:
    job_dir = ensure_dir(settings.jobs_dir / record.id)
    video_path = Path(record.source_video_path or "")
    audio_path = job_dir / "audio" / "source.wav"

    record = _mark_step(record, "extract_audio", "running", "Extracting audio for transcription.")
    ensure_dir(audio_path.parent)
    run_command(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(video_path),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-c:a",
            "pcm_s16le",
            str(audio_path),
        ]
    )
    record = _mark_step(record, "extract_audio", "completed", "Audio extracted.")

    record = _mark_step(record, "transcription", "running", "Running transcript providers.")
    transcript_results: dict[str, tuple] = {}

    if "openai" in record.config.transcript_providers:
        summary, segments = openai_transcription_provider(audio_path, settings, job_dir)
        transcript_results["openai"] = (summary, _limit_segments(segments, settings.source_max_seconds))

    record = record.model_copy(
        update={
            "transcription_runs": {key: value[0] for key, value in transcript_results.items()},
        }
    )
    job_store.save(record)

    selected_provider, selected_segments = pick_best_transcript(transcript_results)
    if not selected_provider or not selected_segments:
        raise RuntimeError("No transcript provider succeeded.")

    record = record.model_copy(update={"selected_transcript_provider": selected_provider})
    record = _mark_step(record, "transcription", "completed", f"Selected transcript provider: {selected_provider}.")

    record = _mark_step(record, "highlight_analysis", "running", "Selecting the strongest clip candidates.")
    highlights = _run_highlight_engine(record, selected_segments, job_dir)
    record = record.model_copy(update={"highlights": highlights})
    record = _mark_step(record, "highlight_analysis", "completed", f"{len(highlights)} clips selected.")

    record = _mark_step(record, "cut_clips", "running", "Rendering clips with ffmpeg.")
    clips = _render_clips(record, video_path, highlights, job_dir)
    record = record.model_copy(update={"clips": clips})
    record = _mark_step(record, "cut_clips", "completed", f"{len(clips)} clips exported.")

    record = _set_status(record, "completed")
    job_store.save(record)


def _run_highlight_engine(record: JobRecord, segments: list[TranscriptSegment], job_dir: Path) -> list[HighlightCandidate]:
    config = record.config
    candidates = heuristic_highlights(
        segments=segments,
        clip_count=max(config.clip_count * 4, config.clip_count),
        min_clip_seconds=config.min_clip_seconds,
        max_clip_seconds=config.max_clip_seconds,
    )
    provider = config.highlight_provider

    if provider == "heuristic":
        return candidates[: config.clip_count]
    if provider == "openrouter":
        return openrouter_highlights(settings, candidates, config.clip_count, config.highlight_model)
    if provider == "codex_cli":
        return codex_cli_highlights(candidates, config.clip_count, config.highlight_model, job_dir)
    raise RuntimeError(f"Unsupported highlight provider: {provider}")


def _ffmpeg_segment_to_file(
    video_path: Path,
    video_meta,
    start: float,
    end: float,
    crop_center_x: float,
    crop_center_y: float,
    output_path: Path,
) -> None:
    command = [
        "ffmpeg",
        "-y",
        "-ss",
        f"{start:.3f}",
        "-to",
        f"{end:.3f}",
        "-i",
        str(video_path),
    ]
    width = int(getattr(video_meta, "width", 0) or 0)
    height = int(getattr(video_meta, "height", 0) or 0)
    if width > 0 and height > 0:
        crop_width, crop_height, crop_x, crop_y = crop_geometry(width, height, crop_center_x, crop_center_y)
        command.extend(["-vf", f"crop={crop_width}:{crop_height}:{crop_x}:{crop_y}"])
    command.extend(
        [
            "-c:v",
            "libx264",
            "-preset",
            "medium",
            "-crf",
            "20",
            "-c:a",
            "aac",
            "-movflags",
            "+faststart",
            str(output_path),
        ]
    )
    run_command(command)


def _render_clips(
    record: JobRecord,
    video_path: Path,
    highlights: list[HighlightCandidate],
    job_dir: Path,
) -> list[ClipArtifact]:
    clips_dir = ensure_dir(job_dir / "clips")
    artifacts: list[ClipArtifact] = []

    for index, highlight in enumerate(highlights, start=1):
        slug = slugify(highlight.title)[:48]
        output_path = clips_dir / f"{index:02d}-{slug}.mp4"
        _ffmpeg_segment_to_file(
            video_path,
            record.source_video_meta,
            highlight.start,
            highlight.end,
            0.5,
            0.5,
            output_path,
        )
        relative_path = output_path.relative_to(settings.jobs_dir)
        artifacts.append(
            ClipArtifact(
                clip_index=index,
                start=highlight.start,
                end=highlight.end,
                duration=round(highlight.end - highlight.start, 2),
                title=highlight.title,
                reason=highlight.reason,
                output_path=str(output_path),
                output_url=f"/artifacts/{relative_path.as_posix()}",
                crop_center_x=0.5,
                crop_center_y=0.5,
                transcript_excerpt=highlight.transcript_excerpt,
            )
        )
    return artifacts


def render_single_clip_job(job_id: str, clip_index: int) -> None:
    """Re-génère un clip MP4 à partir des timings courants du job (édition manuelle)."""
    record = _load(job_id)
    if not record.source_video_path:
        raise RuntimeError("Aucune vidéo source pour ce job.")
    clip = next((c for c in record.clips if c.clip_index == clip_index), None)
    if not clip:
        raise RuntimeError(f"Clip introuvable: {clip_index}")

    video_path = Path(record.source_video_path)
    job_dir = settings.jobs_dir / job_id
    clips_dir = ensure_dir(job_dir / "clips")
    slug = slugify(clip.title)[:48]
    output_path = clips_dir / f"{clip_index:02d}-{slug}.mp4"

    meta = dict(record.metadata or {})
    meta["clip_render"] = {"clip_index": clip_index, "status": "running", "error": None}
    record = record.model_copy(update={"metadata": meta})
    job_store.save(record)

    try:
        _ffmpeg_segment_to_file(
            video_path,
            record.source_video_meta,
            clip.start,
            clip.end,
            clip.crop_center_x,
            clip.crop_center_y,
            output_path,
        )
        relative_path = output_path.relative_to(settings.jobs_dir)
        updated = clip.model_copy(
            update={
                "duration": round(clip.end - clip.start, 2),
                "output_path": str(output_path),
                "output_url": f"/artifacts/{relative_path.as_posix()}",
            }
        )
        clips = [updated if c.clip_index == clip_index else c for c in record.clips]
        meta["clip_render"] = {"clip_index": clip_index, "status": "completed", "error": None}
        record = record.model_copy(update={"clips": clips, "metadata": meta, "updated_at": now_utc()})
        job_store.save(record)
    except Exception as exc:  # noqa: BLE001
        meta["clip_render"] = {"clip_index": clip_index, "status": "failed", "error": str(exc)}
        record = record.model_copy(update={"metadata": meta})
        job_store.save(record)
        raise


def _load(job_id: str) -> JobRecord:
    record = job_store.get(job_id)
    if not record:
        raise RuntimeError(f"Job not found: {job_id}")
    return record


def _set_status(record: JobRecord, status: str) -> JobRecord:
    updated = record.model_copy(update={"status": status, "updated_at": now_utc()})
    return job_store.save(updated)


def _mark_step(record: JobRecord, name: str, status: str, message: str) -> JobRecord:
    steps = list(record.steps)
    now = now_utc()
    existing_index = next((idx for idx, item in enumerate(steps) if item.name == name), None)

    if existing_index is None:
        step = JobStep(name=name, status=status, message=message, started_at=now if status == "running" else None)
        if status in {"completed", "failed"}:
            step.finished_at = now
        steps.append(step)
    else:
        step = steps[existing_index]
        step.status = status
        step.message = message
        if status == "running" and not step.started_at:
            step.started_at = now
        if status in {"completed", "failed"}:
            step.finished_at = now
        steps[existing_index] = step

    updated = record.model_copy(update={"steps": steps, "updated_at": now})
    return job_store.save(updated)


def _fail_job(job_id: str, exc: Exception) -> None:
    record = _load(job_id)
    updated = record.model_copy(update={"status": "failed", "error": str(exc), "updated_at": now_utc()})
    job_store.save(updated)
