from __future__ import annotations

import sys
import threading
import time
import re
import logging
import traceback
import textwrap
import os
from pathlib import Path

from app.core.config import get_settings
from app.core.logging import job_log
from app.models.schemas import (
    ClipArtifact,
    HighlightCandidate,
    JobConfig,
    JobRecord,
    JobStep,
    TranscriptSegment,
    YoutubeJobCreate,
)
from app.providers.highlights import codex_cli_highlights, heuristic_highlights, openai_highlights
from app.providers.transcription import (
    openai_transcription_provider,
    pick_best_transcript,
)
from app.services.composition import load_composition, resolve_asset_path
from app.services.job_store import job_store
from app.utils.fs import ensure_dir, now_utc, read_json, slugify
from app.utils.media import crop_geometry, probe_video
from app.utils.process import run_command

settings = get_settings()

STEP_PROGRESS = {
    ("download_video", "running"): 3,
    ("download_video", "completed"): 15,
    ("ingest_upload", "running"): 3,
    ("ingest_upload", "completed"): 15,
    ("extract_audio", "running"): 18,
    ("extract_audio", "completed"): 25,
    ("transcription", "running"): 30,
    ("transcription", "completed"): 55,
    ("highlight_analysis", "running"): 60,
    ("highlight_analysis", "completed"): 72,
    ("cut_clips", "running"): 75,
    ("cut_clips", "completed"): 99,
}


def _escape_drawtext_text(value: str) -> str:
    return (
        value.replace("\\", "\\\\")
        .replace("'", "\u2019")
        .replace(":", r"\:")
        .replace("%", r"\%")
        .replace("\n", r"\n")
    )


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


def _trim_video_to_max_seconds(video_path: Path, max_seconds: int, job_id: str | None = None) -> None:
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
        ],
        job_id=job_id,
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
    job_log(record.id, "job.created", "YouTube job created.", source_label=payload.url)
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
    safe_filename = Path(filename).name
    safe_filename = re.sub(r"[^a-zA-Z0-9._ -]+", "-", safe_filename).strip(". ") or "upload.mp4"
    record = job_store.create(source_type="upload", source_label=safe_filename, config=config)
    job_log(
        record.id,
        "job.created",
        "Upload job created.",
        source_label=safe_filename,
        size_bytes=len(file_bytes),
    )
    job_dir = ensure_dir(settings.jobs_dir / record.id)
    uploads_dir = ensure_dir(job_dir / "source")
    upload_path = uploads_dir / safe_filename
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
        job_log(job_id, "pipeline.start", "YouTube pipeline started.")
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
            ],
            job_id=job_id,
        )
        _trim_video_to_max_seconds(video_path, settings.source_max_seconds, job_id)
        record = _mark_step(record, "download_video", "completed", "YouTube source video downloaded.")
        record = record.model_copy(update={"source_video_path": str(video_path), "source_video_meta": probe_video(video_path)})
        job_store.save(record)

        _continue_pipeline(record, url=url)
    except Exception as exc:  # noqa: BLE001
        _fail_job(job_id, exc)


def _run_local_pipeline(job_id: str, video_path: Path) -> None:
    record = _load(job_id)
    try:
        job_log(job_id, "pipeline.start", "Local upload pipeline started.", source_path=str(video_path))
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
        ],
        job_id=record.id,
    )
    record = _mark_step(record, "extract_audio", "completed", "Audio extracted.")

    record = _mark_step(record, "transcription", "running", "Running transcript providers.")
    transcript_results: dict[str, tuple] = {}

    if "openai" in record.config.transcript_providers:
        summary, segments = openai_transcription_provider(
            audio_path,
            settings,
            job_dir,
            progress_callback=lambda done, total: _set_progress(
                record.id,
                30 + round((done / max(1, total)) * 24),
                step_name="transcription",
                message=f"Transcribing audio chunk {done}/{total}.",
            ),
        )
        transcript_results["openai"] = (summary, _limit_segments(segments, settings.source_max_seconds))

    record = _load(record.id).model_copy(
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
    job_log(record.id, "highlight.start", "Highlight selection started.", provider=record.config.highlight_provider)
    highlights = _run_highlight_engine(record, selected_segments, job_dir)
    job_log(record.id, "highlight.complete", f"{len(highlights)} highlight candidates selected.")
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
    if provider == "openai":
        return openai_highlights(settings, candidates, config.clip_count, config.highlight_model)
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
    composition=None,
    caption_segments: list[TranscriptSegment] | None = None,
    job_id: str | None = None,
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
    render_items = []
    if composition:
        for item in sorted(composition.items, key=lambda entry: entry.z_index):
            if item.kind not in {"image", "video"}:
                continue
            asset_path = resolve_asset_path(composition.job_id, item.asset_url)
            if not asset_path:
                continue
            if item.kind == "image":
                command.extend(["-loop", "1", "-i", str(asset_path)])
            else:
                command.extend(["-stream_loop", "-1", "-i", str(asset_path)])
            render_items.append(item)

    width = int(getattr(video_meta, "width", 0) or 0)
    height = int(getattr(video_meta, "height", 0) or 0)
    filters = []
    if width > 0 and height > 0:
        crop_width, crop_height, crop_x, crop_y = crop_geometry(width, height, crop_center_x, crop_center_y)
        filters.append(
            f"[0:v]crop={crop_width}:{crop_height}:{crop_x}:{crop_y},"
            "scale=1080:1920,setsar=1,setpts=PTS-STARTPTS[vbase]"
        )
    else:
        filters.append("[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,setpts=PTS-STARTPTS[vbase]")

    previous = "vbase"
    for index, item in enumerate(render_items, start=1):
        overlay_width = max(2, int(round(item.width * 1080)))
        overlay_height = max(2, int(round(item.height * 1920)))
        overlay_x = int(round(item.x * 1080))
        overlay_y = int(round(item.y * 1920))
        item_start = max(0.0, float(item.start))
        item_end = max(item_start + 0.1, item_start + float(item.duration))
        filters.append(
            f"[{index}:v]trim=duration={float(item.duration):.3f},"
            f"setpts=PTS-STARTPTS+{item_start:.3f}/TB,"
            f"scale={overlay_width}:{overlay_height}:force_original_aspect_ratio=decrease,"
            f"pad={overlay_width}:{overlay_height}:(ow-iw)/2:(oh-ih)/2:color=black@0,"
            f"format=rgba,colorchannelmixer=aa={float(item.opacity):.3f}[overlay{index}]"
        )
        output_label = f"v{index}"
        filters.append(
            f"[{previous}][overlay{index}]overlay={overlay_x}:{overlay_y}:"
            f"enable='between(t,{item_start:.3f},{item_end:.3f})'[{output_label}]"
        )
        previous = output_label

    text_items = sorted(
        [item for item in (composition.items if composition else []) if item.kind == "text" and item.text],
        key=lambda entry: entry.z_index,
    )
    for text_index, item in enumerate(text_items, start=1):
        raw_text = str(item.text or "")
        escaped_text = _escape_drawtext_text(raw_text)
        font_size = max(18, int(float(item.style.get("fontSize", 42))))
        color = str(item.style.get("color", "#ffffff")).replace("#", "0x")
        x = int(round(item.x * 1080))
        y = int(round(item.y * 1920))
        item_start = max(0.0, float(item.start))
        item_end = max(item_start + 0.1, item_start + float(item.duration))
        output_label = f"vtext{text_index}"
        filters.append(
            f"[{previous}]drawtext=text='{escaped_text}':x={x}:y={y}:"
            f"fontsize={font_size}:fontcolor={color}@{float(item.opacity):.3f}:"
            "borderw=3:bordercolor=black@0.85:"
            f"enable='between(t,{item_start:.3f},{item_end:.3f})'[{output_label}]"
        )
        previous = output_label

    captions = composition.captions if composition else None
    if captions and captions.enabled and caption_segments:
        caption_width = max(120, int(round(captions.width * 1080)))
        caption_height = max(80, int(round(captions.height * 1920)))
        caption_x = int(round(captions.x * 1080))
        caption_y = int(round(captions.y * 1920))
        font_size = max(24, min(180, int(captions.font_size)))
        chars_per_line = max(8, int(caption_width / max(1, font_size * 0.58)))
        primary_color = str(captions.color).replace("#", "0x")
        accent_color = str(captions.accent_color).replace("#", "0x")
        background_color = str(captions.background_color).replace("#", "0x")
        windows_font = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts" / "arialbd.ttf"
        font_option = ""
        if windows_font.exists():
            escaped_font_path = windows_font.as_posix().replace(":", r"\:")
            font_option = f"fontfile='{escaped_font_path}':"

        for caption_index, segment in enumerate(caption_segments, start=1):
            local_start = max(0.0, float(segment.start) - start)
            local_end = min(end - start, float(segment.end) - start)
            if local_end <= local_start:
                continue
            caption_text = str(segment.text or "").strip()
            if not caption_text:
                continue
            if captions.template in {"impact", "box"}:
                caption_text = caption_text.upper()
            lines = textwrap.wrap(caption_text, width=chars_per_line, break_long_words=False) or [caption_text]
            color = accent_color if captions.template == "karaoke" else primary_color
            decoration = "borderw=6:bordercolor=black@0.9:shadowx=2:shadowy=3:shadowcolor=black@0.65"
            if captions.template == "box":
                color = background_color
                decoration = f"box=1:boxcolor={accent_color}@1:boxborderw=24:borderw=0"
            elif captions.template == "minimal":
                decoration = f"box=1:boxcolor={background_color}@0.76:boxborderw=18:borderw=0"
            elif captions.template == "karaoke":
                decoration = "borderw=4:bordercolor=black@0.88:shadowx=2:shadowy=2:shadowcolor=black@0.65"

            line_height = int(round(font_size * 1.08))
            total_height = line_height * len(lines)
            first_line_y = caption_y + max(0, (caption_height - total_height) // 2)
            for line_index, line in enumerate(lines, start=1):
                escaped = _escape_drawtext_text(line)
                output_label = f"vcaption{caption_index}_{line_index}"
                line_y = first_line_y + ((line_index - 1) * line_height)
                filters.append(
                    f"[{previous}]drawtext={font_option}text='{escaped}':"
                    f"x={caption_x}+({caption_width}-text_w)/2:y={line_y}:"
                    f"fontsize={font_size}:fontcolor={color}:{decoration}:"
                    f"enable='between(t,{local_start:.3f},{local_end:.3f})'[{output_label}]"
                )
                previous = output_label

    command.extend(["-filter_complex", ";".join(filters), "-map", f"[{previous}]", "-map", "0:a:0?"])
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
            "-pix_fmt",
            "yuv420p",
            "-t",
            f"{max(0.1, end - start):.3f}",
            "-movflags",
            "+faststart",
            str(output_path),
        ]
    )
    run_command(command, job_id=job_id)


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
            job_id=record.id,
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
        render_progress = 75 + round((index / max(1, len(highlights))) * 24)
        _set_progress(
            record.id,
            render_progress,
            step_name="cut_clips",
            message=f"Rendering clip {index}/{len(highlights)}.",
        )
    return artifacts


def render_single_clip_job(job_id: str, clip_index: int) -> None:
    """Regenerate an MP4 clip from the job's current timings after manual editing."""
    record = _load(job_id)
    if not record.source_video_path:
        raise RuntimeError("No source video is available for this job.")
    clip = next((c for c in record.clips if c.clip_index == clip_index), None)
    if not clip:
        raise RuntimeError(f"Clip not found: {clip_index}")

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
        composition = load_composition(job_id, clip_index)
        caption_segments = _load_transcript_segments(record)
        _ffmpeg_segment_to_file(
            video_path,
            record.source_video_meta,
            clip.start,
            clip.end,
            clip.crop_center_x,
            clip.crop_center_y,
            output_path,
            composition,
            caption_segments,
            job_id=record.id,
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


def _load_transcript_segments(record: JobRecord) -> list[TranscriptSegment]:
    if not record.selected_transcript_provider:
        return []
    run = record.transcription_runs.get(record.selected_transcript_provider)
    if not run or not run.transcript_path:
        return []
    data = read_json(Path(run.transcript_path), None)
    if not data:
        return []
    return [TranscriptSegment.model_validate(segment) for segment in data.get("segments", [])]


def _load(job_id: str) -> JobRecord:
    record = job_store.get(job_id)
    if not record:
        raise RuntimeError(f"Job not found: {job_id}")
    return record


def _set_status(record: JobRecord, status: str) -> JobRecord:
    progress_percent = 100 if status == "completed" else record.progress_percent
    updated = record.model_copy(
        update={
            "status": status,
            "progress_percent": progress_percent,
            "updated_at": now_utc(),
        }
    )
    saved = job_store.save(updated)
    job_log(
        record.id,
        "status",
        f"Job status changed to {status}.",
        status=status,
        progress_percent=saved.progress_percent,
    )
    return saved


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

    progress_percent = max(record.progress_percent, STEP_PROGRESS.get((name, status), record.progress_percent))
    updated = record.model_copy(
        update={
            "steps": steps,
            "progress_percent": progress_percent,
            "updated_at": now,
        }
    )
    saved = job_store.save(updated)
    job_log(
        record.id,
        "step",
        message,
        step=name,
        status=status,
        progress_percent=progress_percent,
    )
    return saved


def _set_progress(job_id: str, progress_percent: int, step_name: str | None = None, message: str | None = None) -> JobRecord:
    record = _load(job_id)
    steps = list(record.steps)
    if step_name and message:
        step_index = next((idx for idx, item in enumerate(steps) if item.name == step_name), None)
        if step_index is not None:
            step = steps[step_index]
            step.message = message
            steps[step_index] = step
    updated = record.model_copy(
        update={
            "steps": steps,
            "progress_percent": max(record.progress_percent, min(99, max(0, progress_percent))),
            "updated_at": now_utc(),
        }
    )
    saved = job_store.save(updated)
    job_log(
        job_id,
        "progress",
        message or "Progress updated.",
        step=step_name,
        progress_percent=saved.progress_percent,
    )
    return saved


def _fail_job(job_id: str, exc: Exception) -> None:
    record = _load(job_id)
    failed_at = now_utc()
    steps = [
        step.model_copy(update={"status": "failed", "message": str(exc), "finished_at": failed_at})
        if step.status == "running"
        else step
        for step in record.steps
    ]
    updated = record.model_copy(
        update={
            "status": "failed",
            "steps": steps,
            "error": str(exc),
            "updated_at": failed_at,
        }
    )
    job_store.save(updated)
    job_log(
        job_id,
        "pipeline.failed",
        str(exc),
        level=logging.ERROR,
        traceback=traceback.format_exc(),
    )


def retry_job(job_id: str) -> JobRecord:
    record = _load(job_id)
    if not record.source_video_path or not Path(record.source_video_path).exists():
        raise RuntimeError("Source video is missing; this job cannot be retried.")
    reset = record.model_copy(
        update={
            "status": "queued",
            "progress_percent": 0,
            "steps": [],
            "selected_transcript_provider": None,
            "transcription_runs": {},
            "highlights": [],
            "clips": [],
            "error": None,
            "updated_at": now_utc(),
        }
    )
    saved = job_store.save(reset)
    job_log(job_id, "job.retry", "Job queued for retry.")
    threading.Thread(
        target=_run_local_pipeline,
        args=(job_id, Path(saved.source_video_path)),
        daemon=True,
    ).start()
    return saved
