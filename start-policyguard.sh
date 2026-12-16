#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js is not installed. Install Node.js 22.5+ (or 24+) and try again." >&2
  exit 1
fi

if ! node -e "require('node:sqlite')" >/dev/null 2>&1; then
  echo "ERROR: Node.js $(node -v) does not support node:sqlite. Install Node.js 22.5+ (or 24+) and try again." >&2
  exit 1
fi

if [ ! -d "$SCRIPT_DIR/node_modules/ethers" ]; then
  echo "ERROR: Dependencies are missing. Run ./setup-policyguard.sh (or npm install) first." >&2
  exit 1
fi

RUN_SAMPLE=0
for arg in "$@"; do
  case "$arg" in
    --sample)
      RUN_SAMPLE=1
      ;;
    --no-browser)
      export POLICYGUARD_NO_BROWSER=1
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Usage: ./start-policyguard.sh [--sample] [--no-browser]" >&2
      exit 1
      ;;
  esac
done

if [ "$RUN_SAMPLE" -eq 1 ]; then
  echo "Preparing optional fictional sample accounts. Stop PolicyGuard before this step."
  exec node scripts/sample-data.js
fi

echo "Starting PolicyGuard. The first start compiles and deploys two contracts."
echo "Wait for the ready message, then open http://127.0.0.1:${PORT:-3000}"
echo "Keep this terminal open. Press Ctrl+C to stop safely."
exec node scripts/launch-local.js
