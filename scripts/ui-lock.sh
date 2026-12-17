#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

LOCK_DIR="backups/ui-baseline"
ARCHIVE="$LOCK_DIR/schoovanta-web-ui-baseline.tar.gz"
MANIFEST="$LOCK_DIR/SHA256SUMS"
SOURCE_DIR="apps/web/src/app"

fail() {
  echo "UI LOCK: $1" >&2
  exit 1
}

case "${1:-check}" in
  check)
    [[ -f "$MANIFEST" ]] || fail "baseline manifest is missing. Restore the baseline archive or explicitly refresh it."
    sha256sum --check --quiet "$MANIFEST" || fail "protected UI files changed. Review changes, then restore or explicitly refresh the baseline."
    echo "UI LOCK: verified — protected web UI files match the approved baseline."
    ;;
  refresh)
    [[ "${SCHOOVANTA_UI_UNLOCK:-}" == "I_APPROVE_UI_BASELINE_UPDATE" ]] || fail "refresh requires SCHOOVANTA_UI_UNLOCK=I_APPROVE_UI_BASELINE_UPDATE."
    mkdir -p "$LOCK_DIR"
    tar -czf "$ARCHIVE" "$SOURCE_DIR"
    find "$SOURCE_DIR" -type f -print0 | sort -z | xargs -0 sha256sum > "$MANIFEST"
    echo "UI LOCK: baseline refreshed with explicit approval."
    echo "Archive: $ARCHIVE"
    ;;
  restore)
    [[ -f "$ARCHIVE" ]] || fail "rollback archive is missing: $ARCHIVE"
    echo "This will replace $SOURCE_DIR with the frozen baseline."
    read -r -p "Type RESTORE-UI-BASELINE to continue: " confirmation
    [[ "$confirmation" == "RESTORE-UI-BASELINE" ]] || fail "restore cancelled."
    tar -xzf "$ARCHIVE" -C "$ROOT"
    sha256sum --check --quiet "$MANIFEST" || fail "restored UI does not match its manifest."
    echo "UI LOCK: baseline restored successfully."
    ;;
  *)
    fail "usage: bash scripts/ui-lock.sh [check|refresh|restore]"
    ;;
esac
