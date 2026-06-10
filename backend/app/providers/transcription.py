from __future__ import annotations

import sys
import time
import shutil
from pathlib import Path
from typing import Callable
from urllib.parse import parse_qs, urlparse

import httpx
from openai import OpenAI
from youtube_transcript_api import YouTubeTranscriptApi

from app.core.config import Settings
from app.core.logging import job_log
from app.models.schemas import TranscriptRunSummary, TranscriptSegment
from app.utils.fs import write_json
from app.utils.process import run_command

OPENAI_CHUNK_SECONDS = 20 * 60


def extract_youtube_video_id(url: str) -> str | None:
    parsed = urlparse(url)
    if parsed.hostname in {"youtu.be"}:
        return parsed.path.strip("/") or None
    if parsed.hostname and "youtube.com" in parsed.hostname:
        if parsed.path == "/watch":
            return parse_qs(parsed.query).get("v", [None])[0]
        if parsed.path.startswith("/shorts/") or parsed.path.startswith("/embed/"):
            return parsed.path.strip("/").split("/")[1]
    return None


def transcript_char_count(segments: list[TranscriptSegment]) -> int:
    return sum(len(segment.text) for segment in segments)


def persist_transcript(job_dir: Path, provider: str, segments: list[TranscriptSegment]) -> str:
    payload = {"segments": [segment.model_dump() for segment in segments]}
    path = job_dir / "transcripts" / f"{provider}.json"
    write_json(path, payload)
    return str(path)


def parse_vtt(vtt_path: Path) -> list[TranscriptSegment]:
    segments: list[TranscriptSegment] = []
    block: list[str] = []
    for raw_line in vtt_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw_line.strip()
        if not line:
            if block:
                segment = _parse_vtt_block(block)
                if segment:
                    segments.append(segment)
                block = []
            continue
        if line == "WEBVTT" or line.startswith("NOTE"):
            continue
        block.append(line)
    if block:
        segment = _parse_vtt_block(block)
        if segment:
            segments.append(segment)
    return segments


def _parse_vtt_block(block: list[str]) -> TranscriptSegment | None:
    if not block:
        return None
    timestamp_line = next((line for line in block if "-->" in line), None)
    if not timestamp_line:
        return None
    start_raw, end_raw = [item.strip().split(" ")[0] for item in timestamp_line.split("-->")]
    text_lines = [line for line in block if "-->" not in line and not line.isdigit()]
    text = " ".join(text_lines).strip()
    if not text:
        return None
    return TranscriptSegment(start=vtt_to_seconds(start_raw), end=vtt_to_seconds(end_raw), text=text)


def vtt_to_seconds(value: str) -> float:
    parts = value.replace(",", ".").split(":")
    if len(parts) == 3:
        hours, minutes, seconds = parts
        return int(hours) * 3600 + int(minutes) * 60 + float(seconds)
    minutes, seconds = parts
    return int(minutes) * 60 + float(seconds)


def youtube_transcript_provider(
    url: str,
    settings: Settings,
    job_dir: Path,
) -> tuple[TranscriptRunSummary, list[TranscriptSegment]]:
    started = time.perf_counter()
    try:
        video_id = extract_youtube_video_id(url)
        if not video_id:
            raise RuntimeError("Invalid YouTube URL.")

        transcript = YouTubeTranscriptApi.get_transcript(video_id, languages=settings.transcript_languages)
        segments = [
            TranscriptSegment(
                start=float(item["start"]),
                end=float(item["start"]) + float(item.get("duration", 0)),
                text=str(item["text"]).replace("\n", " ").strip(),
            )
            for item in transcript
            if str(item.get("text", "")).strip()
        ]
        transcript_path = persist_transcript(job_dir, "youtube", segments)
        elapsed = time.perf_counter() - started
        return (
            TranscriptRunSummary(
                provider="youtube",
                ok=True,
                elapsed_seconds=elapsed,
                language=settings.transcript_languages[0] if settings.transcript_languages else None,
                segment_count=len(segments),
                character_count=transcript_char_count(segments),
                transcript_path=transcript_path,
            ),
            segments,
        )
    except Exception as exc:  # noqa: BLE001
        elapsed = time.perf_counter() - started
        return (
            TranscriptRunSummary(provider="youtube", ok=False, elapsed_seconds=elapsed, error=str(exc)),
            [],
        )


def youtube_subtitle_download_provider(
    url: str,
    settings: Settings,
    job_dir: Path,
) -> tuple[TranscriptRunSummary, list[TranscriptSegment]]:
    started = time.perf_counter()
    try:
        subtitles_dir = job_dir / "yt_subtitles"
        subtitles_dir.mkdir(parents=True, exist_ok=True)
        output_template = subtitles_dir / "subtitle"
        run_command(
            [
                sys.executable,
                "-m",
                "yt_dlp",
                "--skip-download",
                "--write-auto-sub",
                "--write-sub",
                "--sub-langs",
                ",".join(f"{lang}.*" for lang in settings.transcript_languages),
                "--sub-format",
                "vtt",
                "-o",
                str(output_template),
                url,
            ]
        )
        files = sorted(subtitles_dir.glob("*.vtt"))
        if not files:
            raise RuntimeError("No subtitle file generated by yt-dlp.")
        segments = parse_vtt(files[0])
        transcript_path = persist_transcript(job_dir, "youtube", segments)
        elapsed = time.perf_counter() - started
        return (
            TranscriptRunSummary(
                provider="youtube",
                ok=True,
                elapsed_seconds=elapsed,
                language=settings.transcript_languages[0] if settings.transcript_languages else None,
                segment_count=len(segments),
                character_count=transcript_char_count(segments),
                transcript_path=transcript_path,
            ),
            segments,
        )
    except Exception as exc:  # noqa: BLE001
        elapsed = time.perf_counter() - started
        return (
            TranscriptRunSummary(provider="youtube", ok=False, elapsed_seconds=elapsed, error=str(exc)),
            [],
        )


def openai_transcription_provider(
    audio_path: Path,
    settings: Settings,
    job_dir: Path,
    progress_callback: Callable[[int, int], None] | None = None,
) -> tuple[TranscriptRunSummary, list[TranscriptSegment]]:
    started = time.perf_counter()
    if not settings.openai_api_key:
        return (
            TranscriptRunSummary(provider="openai", ok=False, error="OPENAI_API_KEY is missing."),
            [],
        )

    try:
        client = OpenAI(api_key=settings.openai_api_key)
        job_id = job_dir.name
        chunks_dir = job_dir / "audio" / "openai-chunks"
        if chunks_dir.exists():
            shutil.rmtree(chunks_dir)
        chunks_dir.mkdir(parents=True, exist_ok=True)
        chunk_pattern = chunks_dir / "chunk-%04d.mp3"
        run_command(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(audio_path),
                "-map",
                "0:a:0",
                "-ac",
                "1",
                "-ar",
                "16000",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "48k",
                "-f",
                "segment",
                "-segment_time",
                str(OPENAI_CHUNK_SECONDS),
                "-reset_timestamps",
                "1",
                str(chunk_pattern),
            ],
            job_id=job_id,
        )
        chunk_paths = sorted(chunks_dir.glob("chunk-*.mp3"))
        if not chunk_paths:
            raise RuntimeError("No audio chunk was generated for transcription.")

        job_log(
            job_id,
            "transcription.chunks_ready",
            f"{len(chunk_paths)} audio chunks generated.",
            chunk_count=len(chunk_paths),
            chunk_seconds=OPENAI_CHUNK_SECONDS,
            total_bytes=sum(path.stat().st_size for path in chunk_paths),
        )

        segments: list[TranscriptSegment] = []
        language: str | None = None
        for index, chunk_path in enumerate(chunk_paths):
            job_log(
                job_id,
                "transcription.chunk_start",
                f"Transcribing chunk {index + 1}/{len(chunk_paths)}.",
                chunk_index=index + 1,
                chunk_count=len(chunk_paths),
                size_bytes=chunk_path.stat().st_size,
            )
            with chunk_path.open("rb") as audio_file:
                response = client.audio.transcriptions.create(
                    model=settings.openai_transcription_model,
                    file=audio_file,
                    response_format="verbose_json",
                    timestamp_granularities=["segment"],
                )
            data = response.model_dump() if hasattr(response, "model_dump") else dict(response)
            if not language:
                language = data.get("language")
            offset = index * OPENAI_CHUNK_SECONDS
            chunk_segments = [
                TranscriptSegment(
                    start=offset + float(item["start"]),
                    end=offset + float(item["end"]),
                    text=str(item["text"]).strip(),
                )
                for item in data.get("segments", [])
                if str(item.get("text", "")).strip()
            ]
            segments.extend(chunk_segments)
            job_log(
                job_id,
                "transcription.chunk_complete",
                f"Chunk {index + 1}/{len(chunk_paths)} transcribed.",
                chunk_index=index + 1,
                chunk_count=len(chunk_paths),
                segment_count=len(chunk_segments),
            )
            if progress_callback:
                progress_callback(index + 1, len(chunk_paths))

        transcript_path = persist_transcript(job_dir, "openai", segments)
        elapsed = time.perf_counter() - started
        return (
            TranscriptRunSummary(
                provider="openai",
                ok=True,
                elapsed_seconds=elapsed,
                language=language,
                segment_count=len(segments),
                character_count=transcript_char_count(segments),
                transcript_path=transcript_path,
            ),
            segments,
        )
    except Exception as exc:  # noqa: BLE001
        elapsed = time.perf_counter() - started
        job_log(job_dir.name, "transcription.error", str(exc), level=40)
        return (
            TranscriptRunSummary(provider="openai", ok=False, elapsed_seconds=elapsed, error=str(exc)),
            [],
        )


def deepgram_transcription_provider(
    audio_path: Path,
    settings: Settings,
    job_dir: Path,
) -> tuple[TranscriptRunSummary, list[TranscriptSegment]]:
    started = time.perf_counter()
    if not settings.deepgram_api_key:
        return (
            TranscriptRunSummary(provider="deepgram", ok=False, error="DEEPGRAM_API_KEY is missing."),
            [],
        )

    try:
        headers = {
            "Authorization": f"Token {settings.deepgram_api_key}",
            "Content-Type": "audio/wav",
        }
        params = {
            "model": settings.deepgram_model,
            "smart_format": "true",
            "utterances": "true",
            "punctuate": "true",
        }
        with httpx.Client(timeout=300.0) as client, audio_path.open("rb") as audio_file:
            response = client.post(
                "https://api.deepgram.com/v1/listen",
                params=params,
                headers=headers,
                content=audio_file.read(),
            )
            response.raise_for_status()
            data = response.json()
        utterances = data.get("results", {}).get("utterances", [])
        segments = [
            TranscriptSegment(start=float(item["start"]), end=float(item["end"]), text=str(item["transcript"]).strip())
            for item in utterances
            if str(item.get("transcript", "")).strip()
        ]
        transcript_path = persist_transcript(job_dir, "deepgram", segments)
        elapsed = time.perf_counter() - started
        return (
            TranscriptRunSummary(
                provider="deepgram",
                ok=True,
                elapsed_seconds=elapsed,
                segment_count=len(segments),
                character_count=transcript_char_count(segments),
                transcript_path=transcript_path,
            ),
            segments,
        )
    except Exception as exc:  # noqa: BLE001
        elapsed = time.perf_counter() - started
        return (
            TranscriptRunSummary(provider="deepgram", ok=False, elapsed_seconds=elapsed, error=str(exc)),
            [],
        )


def assemblyai_transcription_provider(
    audio_path: Path,
    settings: Settings,
    job_dir: Path,
) -> tuple[TranscriptRunSummary, list[TranscriptSegment]]:
    started = time.perf_counter()
    if not settings.assemblyai_api_key:
        return (
            TranscriptRunSummary(provider="assemblyai", ok=False, error="ASSEMBLYAI_API_KEY is missing."),
            [],
        )

    try:
        headers = {"Authorization": settings.assemblyai_api_key}
        with httpx.Client(timeout=300.0) as client, audio_path.open("rb") as audio_file:
            upload_response = client.post("https://api.assemblyai.com/v2/upload", headers=headers, content=audio_file.read())
            upload_response.raise_for_status()
            upload_url = upload_response.json()["upload_url"]

            transcript_response = client.post(
                "https://api.assemblyai.com/v2/transcript",
                headers={**headers, "Content-Type": "application/json"},
                json={
                    "audio_url": upload_url,
                    "speaker_labels": False,
                    "punctuate": True,
                    "format_text": True,
                },
            )
            transcript_response.raise_for_status()
            transcript_id = transcript_response.json()["id"]

            while True:
                poll = client.get(f"https://api.assemblyai.com/v2/transcript/{transcript_id}", headers=headers)
                poll.raise_for_status()
                data = poll.json()
                if data["status"] == "completed":
                    break
                if data["status"] == "error":
                    raise RuntimeError(data.get("error", "AssemblyAI transcript failed."))
                time.sleep(3)

            sentences_response = client.get(
                f"https://api.assemblyai.com/v2/transcript/{transcript_id}/sentences",
                headers=headers,
            )
            sentences_response.raise_for_status()
            sentences = sentences_response.json().get("sentences", [])

        segments = [
            TranscriptSegment(
                start=float(item["start"]) / 1000.0,
                end=float(item["end"]) / 1000.0,
                text=str(item["text"]).strip(),
            )
            for item in sentences
            if str(item.get("text", "")).strip()
        ]
        transcript_path = persist_transcript(job_dir, "assemblyai", segments)
        elapsed = time.perf_counter() - started
        return (
            TranscriptRunSummary(
                provider="assemblyai",
                ok=True,
                elapsed_seconds=elapsed,
                segment_count=len(segments),
                character_count=transcript_char_count(segments),
                transcript_path=transcript_path,
            ),
            segments,
        )
    except Exception as exc:  # noqa: BLE001
        elapsed = time.perf_counter() - started
        return (
            TranscriptRunSummary(provider="assemblyai", ok=False, elapsed_seconds=elapsed, error=str(exc)),
            [],
        )


def pick_best_transcript(results: dict[str, tuple[TranscriptRunSummary, list[TranscriptSegment]]]) -> tuple[str | None, list[TranscriptSegment]]:
    successful = [(provider, result) for provider, result in results.items() if result[0].ok and result[1]]
    if not successful:
        return None, []

    successful.sort(
        key=lambda item: (
            item[0] != "openai",
            -item[1][0].character_count,
            item[1][0].elapsed_seconds,
        )
    )
    provider, result = successful[0]
    return provider, result[1]
