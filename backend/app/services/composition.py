from __future__ import annotations

import re
import uuid
from pathlib import Path

from fastapi.encoders import jsonable_encoder

from app.core.config import get_settings
from app.models.schemas import ClipComposition, CompositionItem
from app.utils.fs import ensure_dir, read_json, write_json

settings = get_settings()


def _composition_dir(job_id: str, clip_index: int) -> Path:
    return ensure_dir(settings.jobs_dir / job_id / "compositions" / str(clip_index))


def _composition_path(job_id: str, clip_index: int) -> Path:
    return _composition_dir(job_id, clip_index) / "composition.json"


def load_composition(job_id: str, clip_index: int) -> ClipComposition:
    raw = read_json(_composition_path(job_id, clip_index), None)
    if raw:
        return ClipComposition.model_validate(raw)
    composition = ClipComposition(job_id=job_id, clip_index=clip_index)
    save_composition(composition)
    return composition


def save_composition(composition: ClipComposition) -> ClipComposition:
    write_json(
        _composition_path(composition.job_id, composition.clip_index),
        jsonable_encoder(composition),
    )
    return composition


def safe_media_filename(filename: str) -> str:
    suffix = Path(filename).suffix.lower()
    stem = re.sub(r"[^a-zA-Z0-9_-]+", "-", Path(filename).stem).strip("-") or "media"
    return f"{uuid.uuid4().hex[:10]}-{stem[:48]}{suffix}"


def save_media(job_id: str, clip_index: int, filename: str, content: bytes) -> tuple[Path, str]:
    assets_dir = ensure_dir(_composition_dir(job_id, clip_index) / "assets")
    path = assets_dir / safe_media_filename(filename)
    path.write_bytes(content)
    relative = path.relative_to(settings.jobs_dir)
    return path, f"/artifacts/{relative.as_posix()}"


def append_media_item(
    composition: ClipComposition,
    *,
    filename: str,
    asset_url: str,
    kind: str,
    duration: float,
) -> CompositionItem:
    item = CompositionItem(
        id=uuid.uuid4().hex[:12],
        kind=kind,
        name=Path(filename).stem[:64] or "Media",
        asset_url=asset_url,
        duration=max(0.25, duration),
        width=0.48 if kind == "video" else 0.4,
        height=0.27 if kind == "video" else 0.24,
        x=0.26 if kind == "video" else 0.3,
        y=0.08,
        z_index=max([entry.z_index for entry in composition.items], default=9) + 1,
    )
    composition.items.append(item)
    save_composition(composition)
    return item


def resolve_asset_path(job_id: str, asset_url: str | None) -> Path | None:
    if not asset_url:
        return None
    marker = f"/artifacts/{job_id}/"
    if not asset_url.startswith(marker):
        return None
    relative = asset_url.removeprefix("/artifacts/")
    candidate = (settings.jobs_dir / relative).resolve()
    job_root = (settings.jobs_dir / job_id).resolve()
    if candidate != job_root and job_root not in candidate.parents:
        return None
    return candidate if candidate.exists() else None
