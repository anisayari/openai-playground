from __future__ import annotations

import sqlite3
import threading
from pathlib import Path

from app.core.config import get_settings
from app.models.schemas import JobRecord
from app.utils.youtube import extract_youtube_video_id

_lock = threading.RLock()


def _db_path() -> Path:
    settings = get_settings()
    path = settings.backend_root / "data" / "app.db"
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(str(_db_path()), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with _lock:
        conn = _connect()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS jobs (
                  id TEXT PRIMARY KEY,
                  source_type TEXT NOT NULL,
                  source_label TEXT NOT NULL,
                  status TEXT NOT NULL,
                  created_at TEXT NOT NULL,
                  updated_at TEXT NOT NULL,
                  clip_count INTEGER NOT NULL DEFAULT 0,
                  process_seconds REAL,
                  youtube_video_id TEXT
                );
                CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs(created_at DESC);
                """
            )
            conn.commit()
        finally:
            conn.close()


def compute_pipeline_duration_seconds(record: JobRecord) -> float | None:
    """Approximate processing duration from the first started step to the latest completion or update."""
    steps = record.steps or []
    starts = [s.started_at for s in steps if s.started_at]
    ends = [s.finished_at for s in steps if s.finished_at]
    if not starts:
        return None
    start = min(starts)
    if record.status in ("completed", "failed") and ends:
        end = max(ends)
    else:
        end = record.updated_at
    delta = (end - start).total_seconds()
    return max(0.0, float(delta))


def upsert_job(record: JobRecord) -> None:
    yid = extract_youtube_video_id(record.source_label) if record.source_type == "youtube" else None
    proc = compute_pipeline_duration_seconds(record)
    clip_count = len(record.clips or [])
    created = record.created_at.isoformat()
    updated = record.updated_at.isoformat()

    with _lock:
        conn = _connect()
        try:
            init_db()
            conn.execute(
                """
                INSERT INTO jobs (
                  id, source_type, source_label, status, created_at, updated_at,
                  clip_count, process_seconds, youtube_video_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  source_type = excluded.source_type,
                  source_label = excluded.source_label,
                  status = excluded.status,
                  updated_at = excluded.updated_at,
                  clip_count = excluded.clip_count,
                  process_seconds = excluded.process_seconds,
                  youtube_video_id = excluded.youtube_video_id
                """,
                (
                    record.id,
                    record.source_type,
                    record.source_label,
                    record.status,
                    created,
                    updated,
                    clip_count,
                    proc,
                    yid,
                ),
            )
            conn.commit()
        finally:
            conn.close()


def list_job_ids_ordered() -> list[str]:
    with _lock:
        conn = _connect()
        try:
            init_db()
            cur = conn.execute("SELECT id FROM jobs ORDER BY datetime(created_at) DESC")
            return [r[0] for r in cur.fetchall()]
        finally:
            conn.close()


def reindex_from_jobs_dir(jobs_dir: Path) -> None:
    """Import or update the index from existing job.json files."""
    from app.utils.fs import read_json
    from app.models.schemas import JobRecord

    init_db()
    if not jobs_dir.is_dir():
        return
    for path in sorted(jobs_dir.glob("*/job.json")):
        raw = read_json(path, None)
        if not raw:
            continue
        try:
            record = JobRecord.model_validate(raw)
            upsert_job(record)
        except Exception:
            continue
