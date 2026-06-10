from __future__ import annotations

import json
import tempfile
from pathlib import Path
from typing import Iterable

from openai import OpenAI
from pydantic import BaseModel

from app.core.config import Settings
from app.models.schemas import HighlightCandidate, TranscriptSegment
from app.utils.process import run_command


class RankedHighlight(BaseModel):
    id: int
    title: str
    reason: str
    score: float


class HighlightSelection(BaseModel):
    clips: list[RankedHighlight]


def build_candidate_windows(
    segments: Iterable[TranscriptSegment],
    min_clip_seconds: int,
    max_clip_seconds: int,
) -> list[HighlightCandidate]:
    windows: list[HighlightCandidate] = []
    current: list[TranscriptSegment] = []
    current_start = 0.0
    keywords = {
        "important",
        "incroyable",
        "wow",
        "attention",
        "secret",
        "erreur",
        "risque",
        "argent",
        "ia",
        "intelligence",
        "robot",
        "pourquoi",
        "comment",
    }

    for segment in segments:
        if not current:
            current_start = segment.start
        current.append(segment)
        duration = segment.end - current_start
        text = " ".join(item.text for item in current).strip()
        end_sentence = text.endswith((".", "!", "?", "…"))
        should_flush = duration >= max_clip_seconds or (duration >= min_clip_seconds and end_sentence)
        if should_flush:
            score = float(sum(text.lower().count(keyword) for keyword in keywords))
            score += min(len(text) / 180.0, 4.0)
            windows.append(
                HighlightCandidate(
                    start=current_start,
                    end=current[-1].end,
                    score=score,
                    title=text[:80] or f"Clip {len(windows) + 1}",
                    reason="Heuristic score based on transcript density and keywords.",
                    transcript_excerpt=text,
                )
            )
            current = []

    if current:
        text = " ".join(item.text for item in current).strip()
        windows.append(
            HighlightCandidate(
                start=current_start,
                end=current[-1].end,
                score=min(len(text) / 200.0, 4.0),
                title=text[:80] or f"Clip {len(windows) + 1}",
                reason="Fallback window from remaining transcript.",
                transcript_excerpt=text,
            )
        )

    windows = [window for window in windows if (window.end - window.start) >= float(min_clip_seconds)]
    windows.sort(key=lambda item: item.score, reverse=True)
    return windows


def heuristic_highlights(
    segments: list[TranscriptSegment],
    clip_count: int,
    min_clip_seconds: int,
    max_clip_seconds: int,
) -> list[HighlightCandidate]:
    candidates = build_candidate_windows(segments, min_clip_seconds, max_clip_seconds)
    return candidates[:clip_count]


def llm_prompt(candidates: list[HighlightCandidate], clip_count: int) -> str:
    candidate_rows = []
    for idx, item in enumerate(candidates, start=1):
        candidate_rows.append(
            {
                "id": idx,
                "start": item.start,
                "end": item.end,
                "duration": round(item.end - item.start, 2),
                "transcript_excerpt": item.transcript_excerpt[:1200],
            }
        )

    return (
        "You are selecting the best short-form clips from a long-form transcript.\n"
        "Use each candidate id exactly as provided and score each selected clip from 0 to 10.\n"
        f"Select at most {clip_count} clips. Prefer clips that are self-contained, emotionally clear, "
        "useful on social media, and understandable without extra setup.\n\n"
        f"Candidates:\n{json.dumps(candidate_rows, ensure_ascii=False, indent=2)}"
    )


def highlight_schema() -> dict:
    return {
        "type": "object",
        "properties": {
            "clips": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "integer"},
                        "title": {"type": "string"},
                        "reason": {"type": "string"},
                        "score": {"type": "number"},
                    },
                    "required": ["id", "title", "reason", "score"],
                    "additionalProperties": False,
                },
            }
        },
        "required": ["clips"],
        "additionalProperties": False,
    }


def openai_highlights(
    settings: Settings,
    candidates: list[HighlightCandidate],
    clip_count: int,
    model: str | None,
) -> list[HighlightCandidate]:
    if not settings.openai_api_key:
        raise RuntimeError("OPENAI_API_KEY is missing.")
    if not candidates:
        return []

    client = OpenAI(api_key=settings.openai_api_key)
    response = client.responses.parse(
        model=model or settings.openai_highlight_model,
        instructions=(
            "You are an expert short-form video editor. Select only candidates that can stand alone "
            "and write concise French titles and reasons when the transcript is in French."
        ),
        input=llm_prompt(candidates, clip_count),
        text_format=HighlightSelection,
        max_output_tokens=2000,
        store=False,
        timeout=120.0,
    )
    parsed = response.output_parsed
    if parsed is None:
        raise RuntimeError("OpenAI did not return a structured highlight selection.")

    ranked: list[HighlightCandidate] = []
    by_id = {idx + 1: candidate for idx, candidate in enumerate(candidates)}
    for row in parsed.clips:
        source = by_id.get(row.id)
        if not source:
            continue
        ranked.append(
            HighlightCandidate(
                start=source.start,
                end=source.end,
                score=row.score,
                title=row.title,
                reason=row.reason,
                transcript_excerpt=source.transcript_excerpt,
            )
        )
    return ranked[:clip_count]


def codex_cli_highlights(
    candidates: list[HighlightCandidate],
    clip_count: int,
    model: str | None,
    workdir: Path,
) -> list[HighlightCandidate]:
    prompt = llm_prompt(candidates, clip_count)
    schema = highlight_schema()

    with tempfile.TemporaryDirectory(prefix="codex-auto-short-") as tmp:
        tmp_path = Path(tmp)
        schema_path = tmp_path / "schema.json"
        output_path = tmp_path / "output.json"
        schema_path.write_text(json.dumps(schema, ensure_ascii=False, indent=2), encoding="utf-8")

        command = [
            "codex",
            "exec",
            "--skip-git-repo-check",
            "--sandbox",
            "read-only",
            "--cd",
            str(workdir),
            "--output-schema",
            str(schema_path),
            "--output-last-message",
            str(output_path),
        ]
        if model:
            command.extend(["--model", model])
        command.append(prompt)
        run_command(command, cwd=workdir)

        parsed = json.loads(output_path.read_text(encoding="utf-8"))

    by_id = {idx + 1: candidate for idx, candidate in enumerate(candidates)}
    ranked: list[HighlightCandidate] = []
    for row in parsed.get("clips", []):
        source = by_id.get(int(row["id"]))
        if not source:
            continue
        ranked.append(
            HighlightCandidate(
                start=source.start,
                end=source.end,
                score=float(row.get("score", source.score)),
                title=row.get("title", source.title),
                reason=row.get("reason", source.reason),
                transcript_excerpt=source.transcript_excerpt,
            )
        )
    return ranked[:clip_count]
