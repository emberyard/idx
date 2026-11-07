#!/bin/bash
# WAS | NOW composite. See ASSET-TOOLS-HOWTO.md.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
exec python3 -I "$ROOT/scripts/capture/annotate_render.py" "$@"
