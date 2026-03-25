from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Optional


class CommandError(RuntimeError):
    pass


def run_command(
    command: list[str],
    cwd: Optional[Path] = None,
    check: bool = True,
    capture_output: bool = True,
) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(
        command,
        cwd=str(cwd) if cwd else None,
        text=True,
        capture_output=capture_output,
    )
    if check and result.returncode != 0:
        stderr = (result.stderr or "").strip()
        stdout = (result.stdout or "").strip()
        raise CommandError(stderr or stdout or f"Command failed: {' '.join(command)}")
    return result
