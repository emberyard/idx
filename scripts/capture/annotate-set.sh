#!/bin/bash
# Folder or manifest → composites, sliders, contact sheets, gallery.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
exec python3 -I "$ROOT/scripts/capture/annotate_set.py" "$@"
