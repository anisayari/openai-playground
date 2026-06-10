from __future__ import annotations

import threading
import uuid
from pathlib import Path

from fastapi.encoders import jsonable_encoder

from app.core.config import get_settings
from app.models.schemas import JobConfig, JobRecord
from app.services.local_db import upsert_job
from app.utils.fs import ensure_dir, now_utc, read_json, write_json


class JobStore:
    def __init__(self) -> None:
        self.settings = get_settings()
        self._lock = threading.Lock()
        self._jobs: dict[str, JobRecord] = {}
        ensure_dir(self.settings.jobs_dir)

    def create(self, source_type: str, source_label: str, config: JobConfig) -> JobRecord:
        with self._lock:
            job_id = uuid.uuid4().hex[:12]
            now = now_utc()
            record = JobRecord(
                id=job_id,
                status="queued",
                source_type=source_type,
                source_label=source_label,
                created_at=now,
                updated_at=now,
                config=config,
            )
            self._jobs[job_id] = record
            self._persist(record)
            return record

    def get(self, job_id: str) -> JobRecord | None:
        with self._lock:
            if job_id in self._jobs:
                return self._jobs[job_id]
        path = self._job_dir(job_id) / "job.json"
        raw = read_json(path, None)
        if not raw:
            return None
        record = JobRecord.model_validate(raw)
        with self._lock:
            self._jobs[job_id] = record
        return record

    def save(self, record: JobRecord) -> JobRecord:
        record.updated_at = now_utc()
        with self._lock:
            self._jobs[record.id] = record
            self._persist(record)
        return record

    def _persist(self, record: JobRecord) -> None:
        write_json(self._job_dir(record.id) / "job.json", jsonable_encoder(record))
        upsert_job(record)

    def _job_dir(self, job_id: str) -> Path:
        return ensure_dir(self.settings.jobs_dir / job_id)

    def list_all(self) -> list[JobRecord]:
        """Liste les jobs persistés, ordre SQLite (created_at DESC)."""
        from app.services.local_db import list_job_ids_ordered, reindex_from_jobs_dir

        ids = list_job_ids_ordered()
        if not ids and self.settings.jobs_dir.exists():
            reindex_from_jobs_dir(self.settings.jobs_dir)
            ids = list_job_ids_ordered()
        items: list[JobRecord] = []
        for job_id in ids:
            record = self.get(job_id)
            if record:
                items.append(record)
        if not items:
            for path in sorted(self.settings.jobs_dir.glob("*/job.json"), key=lambda p: p.stat().st_mtime, reverse=True):
                job_id = path.parent.name
                record = self.get(job_id)
                if record:
                    items.append(record)
        return items


job_store = JobStore()
