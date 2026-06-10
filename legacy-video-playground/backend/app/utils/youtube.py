from __future__ import annotations

import re

_YOUTUBE_ID_RE = re.compile(
    r"(?:youtube\.com/(?:watch\?(?:[^&]*&)*v=|embed/|shorts/)|youtu\.be/)([a-zA-Z0-9_-]{11})"
)


def extract_youtube_video_id(url: str) -> str | None:
    if not url:
        return None
    m = _YOUTUBE_ID_RE.search(url.strip())
    if m:
        return m.group(1)
    return None


def youtube_thumbnail_url(video_id: str, quality: str = "mqdefault") -> str:
    """quality: default, mqdefault, hqdefault, sddefault, maxresdefault"""
    return f"https://img.youtube.com/vi/{video_id}/{quality}.jpg"
