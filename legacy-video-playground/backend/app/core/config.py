from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: str = "development"
    app_host: str = "127.0.0.1"
    app_port: int = 8000
    cors_origins: str = "http://127.0.0.1:5173,http://localhost:5173"
    ffmpeg_path: str = ""
    ffprobe_path: str = ""

    openai_api_key: str = ""
    openai_transcription_model: str = "whisper-1"
    openai_highlight_model: str = "gpt-5.4-mini"

    deepgram_api_key: str = ""
    deepgram_model: str = "nova-2"

    assemblyai_api_key: str = ""
    youtube_transcript_langs: str = "fr,en"
    source_max_seconds: int = 0

    default_clip_count: int = 5
    default_min_clip_seconds: int = 20
    default_max_clip_seconds: int = 55

    backend_root: Path = Field(default_factory=lambda: Path(__file__).resolve().parents[2])

    @property
    def jobs_dir(self) -> Path:
        return self.backend_root / "data" / "jobs"

    @property
    def logs_dir(self) -> Path:
        return self.backend_root / "data" / "logs"

    @property
    def allowed_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def transcript_languages(self) -> list[str]:
        return [lang.strip() for lang in self.youtube_transcript_langs.split(",") if lang.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
