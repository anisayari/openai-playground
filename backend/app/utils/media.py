from __future__ import annotations

import json
from pathlib import Path

from app.utils.process import run_command


def _even(value: int) -> int:
    return value if value % 2 == 0 else value - 1


def probe_video(path: Path) -> dict[str, float | int] | None:
    if not path.exists():
        return None

    result = run_command(
        [
            "ffprobe",
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_streams",
            "-show_format",
            str(path),
        ]
    )
    payload = json.loads(result.stdout or "{}")
    streams = payload.get("streams", [])
    video_stream = next((stream for stream in streams if stream.get("codec_type") == "video"), None)
    if not video_stream:
        return None

    width = int(video_stream.get("width") or 0)
    height = int(video_stream.get("height") or 0)
    duration = float(payload.get("format", {}).get("duration") or 0.0)
    size_bytes = int(payload.get("format", {}).get("size") or path.stat().st_size)

    return {
        "width": width,
        "height": height,
        "duration_seconds": duration,
        "size_bytes": size_bytes,
    }


def crop_geometry(
    width: int,
    height: int,
    crop_center_x: float,
    crop_center_y: float,
) -> tuple[int, int, int, int]:
    target_ratio = 16 / 9
    source_ratio = width / height if height else target_ratio

    if source_ratio >= target_ratio:
        crop_height = _even(height)
        crop_width = _even(int(crop_height * target_ratio))
    else:
        crop_width = _even(width)
        crop_height = _even(int(crop_width / target_ratio))

    max_x = max(0, width - crop_width)
    max_y = max(0, height - crop_height)

    center_x = min(max(crop_center_x, 0.0), 1.0) * width
    center_y = min(max(crop_center_y, 0.0), 1.0) * height

    x = int(round(center_x - crop_width / 2))
    y = int(round(center_y - crop_height / 2))
    x = min(max(0, x), max_x)
    y = min(max(0, y), max_y)

    return crop_width, crop_height, x, y
