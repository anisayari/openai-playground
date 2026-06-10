from __future__ import annotations

from contextlib import asynccontextmanager
import time

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.core.config import get_settings
from app.core.logging import app_logger, configure_logging
from app.routers.jobs import router as jobs_router
from app.utils.fs import ensure_dir

settings = get_settings()
ensure_dir(settings.jobs_dir)
configure_logging()


@asynccontextmanager
async def lifespan(app: FastAPI):
    from app.services import local_db
    from app.services.job_store import job_store

    local_db.init_db()
    local_db.reindex_from_jobs_dir(job_store.settings.jobs_dir)
    yield


app = FastAPI(title="auto-short-local", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(jobs_router)
app.mount("/artifacts", StaticFiles(directory=str(settings.jobs_dir)), name="artifacts")


@app.middleware("http")
async def log_requests(request: Request, call_next):
    started = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        app_logger().exception("http.error method=%s path=%s", request.method, request.url.path)
        raise
    app_logger().info(
        "http.request method=%s path=%s status=%s elapsed_seconds=%.3f",
        request.method,
        request.url.path,
        response.status_code,
        time.perf_counter() - started,
    )
    return response


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
