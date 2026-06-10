from __future__ import annotations

import json
import logging
import threading
from datetime import datetime, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any

from app.core.config import get_settings
from app.utils.fs import ensure_dir

LOGGER_NAME = "auto_short"
_configured = False
_job_log_lock = threading.Lock()


def configure_logging() -> logging.Logger:
    global _configured
    logger = logging.getLogger(LOGGER_NAME)
    if _configured:
        return logger

    settings = get_settings()
    ensure_dir(settings.logs_dir)
    logger.setLevel(logging.INFO)
    logger.propagate = False

    formatter = logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s")
    file_handler = RotatingFileHandler(
        settings.logs_dir / "app.log",
        maxBytes=10 * 1024 * 1024,
        backupCount=5,
        encoding="utf-8",
    )
    file_handler.setFormatter(formatter)
    logger.addHandler(file_handler)

    _configured = True
    return logger


def app_logger() -> logging.Logger:
    return configure_logging()


def job_log(
    job_id: str,
    event: str,
    message: str,
    *,
    level: int = logging.INFO,
    **fields: Any,
) -> None:
    settings = get_settings()
    payload = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "level": logging.getLevelName(level),
        "event": event,
        "message": message,
        **fields,
    }
    path = ensure_dir(settings.jobs_dir / job_id) / "pipeline.log"
    line = json.dumps(payload, ensure_ascii=False, default=str)
    with _job_log_lock:
        with path.open("a", encoding="utf-8") as handle:
            handle.write(f"{line}\n")
    app_logger().log(level, "job=%s event=%s %s", job_id, event, message)


def job_log_path(job_id: str) -> Path:
    return get_settings().jobs_dir / job_id / "pipeline.log"
