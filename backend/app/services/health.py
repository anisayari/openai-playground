from __future__ import annotations

import shutil
import sqlite3
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Any

from app.core.config import get_settings
from app.services.job_store import job_store
from app.utils.fs import ensure_dir
from app.utils.media import probe_video

settings = get_settings()


def _status_rank(status: str) -> int:
    ranks = {"ok": 0, "ready": 1, "skipped": 1, "warn": 2, "error": 3}
    return ranks.get(status, 3)


def _command_check(binary: str, version_args: list[str]) -> dict[str, Any]:
    path = shutil.which(binary)
    if not path:
        return {
            "id": f"cmd_{binary}",
            "label": binary,
            "status": "error",
            "detail": "Commande introuvable dans le PATH.",
        }

    detail = path
    try:
        result = subprocess.run(
            [binary, *version_args],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        output = (result.stdout or result.stderr or "").strip().splitlines()
        if output:
            detail = f"{path} · {output[0][:140]}"
    except Exception:
        pass

    return {
        "id": f"cmd_{binary}",
        "label": binary,
        "status": "ok",
        "detail": detail,
    }


def _jobs_dir_check() -> dict[str, Any]:
    jobs_dir = ensure_dir(settings.jobs_dir)
    try:
        with NamedTemporaryFile(dir=jobs_dir, prefix=".health-", suffix=".tmp", delete=True):
            pass
        return {
            "id": "jobs_dir",
            "label": "Dossier jobs",
            "status": "ok",
            "detail": str(jobs_dir),
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "id": "jobs_dir",
            "label": "Dossier jobs",
            "status": "error",
            "detail": f"{jobs_dir} · {exc}",
        }


def _sqlite_check() -> dict[str, Any]:
    db_path = settings.backend_root / "data" / "app.db"
    try:
        db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(db_path))
        try:
            conn.execute("SELECT 1")
        finally:
            conn.close()
        return {
            "id": "sqlite",
            "label": "SQLite",
            "status": "ok",
            "detail": str(db_path),
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "id": "sqlite",
            "label": "SQLite",
            "status": "error",
            "detail": f"{db_path} · {exc}",
        }


def _provider_check() -> list[dict[str, Any]]:
    return [
        {
            "id": "provider_openai",
            "label": "OpenAI",
            "status": "ok" if settings.openai_api_key else "warn",
            "detail": "OPENAI_API_KEY configurée." if settings.openai_api_key else "OPENAI_API_KEY absente.",
        },
        {
            "id": "provider_openrouter",
            "label": "OpenRouter",
            "status": "ok" if settings.openrouter_api_key else "warn",
            "detail": "OPENROUTER_API_KEY configurée."
            if settings.openrouter_api_key
            else "OPENROUTER_API_KEY absente.",
        },
    ]


def _job_samples() -> dict[str, Any]:
    jobs = job_store.list_all()
    first_job = jobs[0] if jobs else None
    clip_job = next((job for job in jobs if job.clips), None)
    transcript_job = next((job for job in jobs if job.selected_transcript_provider), None)
    video_job = next((job for job in jobs if job.source_video_path), None)
    youtube_job = next((job for job in jobs if job.source_type == "youtube"), None)

    artifact_url = None
    if video_job and video_job.source_video_path:
        try:
            rel = Path(video_job.source_video_path).relative_to(settings.jobs_dir)
            artifact_url = f"/artifacts/{rel.as_posix()}"
        except ValueError:
            artifact_url = None

    return {
        "job_id": clip_job.id if clip_job else (first_job.id if first_job else None),
        "clip_index": clip_job.clips[0].clip_index if clip_job and clip_job.clips else None,
        "source_video_url": artifact_url,
        "youtube_url": youtube_job.source_label if youtube_job else None,
        "transcript_job_id": transcript_job.id if transcript_job else None,
        "has_transcript": bool(transcript_job),
    }


def _video_probe_check() -> dict[str, Any]:
    jobs = job_store.list_all()
    sample = next((job for job in jobs if job.source_video_path), None)
    if not sample or not sample.source_video_path:
        return {
            "id": "video_probe",
            "label": "Probe vidéo",
            "status": "skipped",
            "detail": "Aucune vidéo locale disponible pour un test ffprobe.",
        }

    try:
        meta = probe_video(Path(sample.source_video_path))
        if not meta:
            return {
                "id": "video_probe",
                "label": "Probe vidéo",
                "status": "warn",
                "detail": "ffprobe a répondu mais aucune piste vidéo n'a été détectée.",
            }
        return {
            "id": "video_probe",
            "label": "Probe vidéo",
            "status": "ok",
            "detail": f"{meta['width']}x{meta['height']} · {round(float(meta['duration_seconds']), 1)}s",
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "id": "video_probe",
            "label": "Probe vidéo",
            "status": "error",
            "detail": str(exc),
        }


def _route_readiness(samples: dict[str, Any], jobs_total: int) -> list[dict[str, Any]]:
    can_update_clip = bool(samples.get("job_id") and samples.get("clip_index") is not None)
    can_upload_from_sample = bool(samples.get("source_video_url"))
    can_reuse_youtube = bool(samples.get("youtube_url"))

    upload_status = "ready" if can_upload_from_sample else "skipped"
    youtube_status = "ready" if can_reuse_youtube else "skipped"
    patch_status = "ready" if can_update_clip else "skipped"
    render_status = "ready" if can_update_clip else "skipped"

    return [
        {"method": "GET", "path": "/health", "status": "ok", "detail": "Route de base disponible."},
        {"method": "GET", "path": "/api/health/report", "status": "ok", "detail": "Rapport détaillé disponible."},
        {"method": "GET", "path": "/api/providers", "status": "ok", "detail": "Liste des providers disponible."},
        {
            "method": "GET",
            "path": "/api/jobs",
            "status": "ok",
            "detail": f"{jobs_total} job(s) indexé(s).",
        },
        {
            "method": "GET",
            "path": "/api/jobs/{job_id}",
            "status": "ok" if samples.get("job_id") else "skipped",
            "detail": "Job de démonstration trouvé." if samples.get("job_id") else "Aucun job disponible.",
        },
        {
            "method": "GET",
            "path": "/api/jobs/{job_id}/transcript",
            "status": "ok" if samples.get("has_transcript") else "skipped",
            "detail": "Transcript disponible." if samples.get("has_transcript") else "Aucun transcript exploitable.",
        },
        {
            "method": "PATCH",
            "path": "/api/jobs/{job_id}",
            "status": patch_status,
            "detail": "Test no-op possible sur un clip existant."
            if can_update_clip
            else "Aucun clip disponible pour un patch de vérification.",
        },
        {
            "method": "POST",
            "path": "/api/jobs/{job_id}/clips/{clip_index}/render",
            "status": render_status,
            "detail": "Un rendu de clip peut être déclenché."
            if can_update_clip
            else "Aucun clip disponible pour un test de rendu.",
        },
        {
            "method": "POST",
            "path": "/api/jobs/upload",
            "status": upload_status,
            "detail": "Une vidéo source locale peut être réinjectée."
            if can_upload_from_sample
            else "Aucune source vidéo locale disponible pour un test d'upload.",
        },
        {
            "method": "POST",
            "path": "/api/jobs/youtube",
            "status": youtube_status,
            "detail": "Une URL YouTube existante peut être rejouée."
            if can_reuse_youtube
            else "Aucune URL YouTube disponible pour un test réel.",
        },
    ]


def build_health_report() -> dict[str, Any]:
    jobs = job_store.list_all()
    jobs_with_clips = sum(1 for job in jobs if job.clips)
    jobs_with_transcript = sum(1 for job in jobs if job.selected_transcript_provider)

    checks = [
        _jobs_dir_check(),
        _sqlite_check(),
        _command_check("ffmpeg", ["-version"]),
        _command_check("ffprobe", ["-version"]),
        _command_check("yt-dlp", ["--version"]),
        _command_check("codex", ["--version"]),
        _video_probe_check(),
        {
            "id": "job_store",
            "label": "Index jobs",
            "status": "ok",
            "detail": f"{len(jobs)} job(s) chargé(s) depuis le store local.",
        },
        *_provider_check(),
    ]

    samples = _job_samples()
    routes = _route_readiness(samples, len(jobs))
    overall = max([_status_rank(check["status"]) for check in checks] + [_status_rank(route["status"]) for route in routes])
    status = {0: "ok", 1: "warn", 2: "warn", 3: "error"}[overall]

    return {
        "status": status,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "summary": {
            "jobs_total": len(jobs),
            "jobs_with_clips": jobs_with_clips,
            "jobs_with_transcript": jobs_with_transcript,
        },
        "samples": samples,
        "checks": checks,
        "routes": routes,
    }
