#!/bin/zsh

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
exec /bin/zsh "$ROOT_DIR/scripts/dev.sh"
