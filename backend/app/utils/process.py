from __future__ import annotations

import os
import subprocess
import shutil
import time
from pathlib import Path
from typing import Optional

from app.core.config import get_settings
from app.core.logging import app_logger, job_log


class CommandError(RuntimeError):
    pass


def _executable_env_var(name: str) -> str | None:
    normalized = Path(name).stem.lower()
    if normalized == "ffmpeg":
        return "FFMPEG_PATH"
    if normalized == "ffprobe":
        return "FFPROBE_PATH"
    return None


def find_executable(name: str) -> str | None:
    direct = Path(name)
    if direct.is_file():
        return str(direct.resolve())

    env_var = _executable_env_var(name)
    configured = os.environ.get(env_var, "").strip() if env_var else ""
    if not configured and env_var:
        configured = str(getattr(get_settings(), env_var.lower(), "")).strip()
    if configured:
        configured_path = Path(configured).expanduser()
        if configured_path.is_file():
            return str(configured_path.resolve())

    system_path = shutil.which(name)
    if system_path:
        return system_path

    executable = f"{name}.exe" if not name.lower().endswith(".exe") else name
    tools_root = Path(__file__).resolve().parents[3] / ".tools" / "ffmpeg"
    if tools_root.is_dir():
        candidates = sorted(
            tools_root.glob(f"**/bin/{executable}"),
            key=lambda path: path.stat().st_mtime,
            reverse=True,
        )
        if candidates:
            return str(candidates[0].resolve())
    return None


def run_command(
    command: list[str],
    cwd: Optional[Path] = None,
    check: bool = True,
    capture_output: bool = True,
    job_id: str | None = None,
) -> subprocess.CompletedProcess[str]:
    resolved_command = list(command)
    executable = find_executable(resolved_command[0])
    if not executable:
        binary = resolved_command[0]
        hint = ""
        env_var = _executable_env_var(binary)
        if env_var:
            hint = f" Configure {env_var} ou place l'exécutable dans .tools/ffmpeg."
        raise CommandError(f"Commande introuvable: {binary}.{hint}")
    resolved_command[0] = executable
    command_preview = " ".join(
        [str(resolved_command[0]), *[str(argument)[:180] for argument in resolved_command[1:8]]]
    )
    if len(resolved_command) > 8:
        command_preview += f" ... ({len(resolved_command) - 8} more args)"
    started = time.perf_counter()
    app_logger().info("command.start cwd=%s command=%s", cwd or "", command_preview)
    if job_id:
        job_log(job_id, "command.start", command_preview, cwd=str(cwd or ""))
    result = subprocess.run(
        resolved_command,
        cwd=str(cwd) if cwd else None,
        text=True,
        capture_output=capture_output,
    )
    elapsed = round(time.perf_counter() - started, 3)
    app_logger().info(
        "command.finish returncode=%s elapsed_seconds=%s command=%s",
        result.returncode,
        elapsed,
        command_preview,
    )
    if job_id:
        job_log(
            job_id,
            "command.finish",
            command_preview,
            returncode=result.returncode,
            elapsed_seconds=elapsed,
        )
    if check and result.returncode != 0:
        stderr = (result.stderr or "").strip()
        stdout = (result.stdout or "").strip()
        error = stderr or stdout or f"Command failed: {command_preview}"
        app_logger().error("command.error command=%s error=%s", command_preview, error)
        if job_id:
            job_log(job_id, "command.error", error, level=40, command=command_preview)
        raise CommandError(error)
    return result
