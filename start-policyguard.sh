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
LOCAL_AI_MODE=0
for arg in "$@"; do
  case "$arg" in
    --sample)
      RUN_SAMPLE=1
      ;;
    --no-browser)
      export POLICYGUARD_NO_BROWSER=1
      ;;
    --local-ai)
      LOCAL_AI_MODE=1
      export POLICYGUARD_AI_PROVIDER=local
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Usage: ./start-policyguard.sh [--sample] [--no-browser] [--local-ai]" >&2
      exit 1
      ;;
  esac
done

if [ "$LOCAL_AI_MODE" -eq 1 ]; then
  LOCAL_URL="${POLICYGUARD_LOCAL_AI_URL:-http://127.0.0.1:8080}"
  LOCAL_URL="${LOCAL_URL%/}"
  LOCAL_URL="${LOCAL_URL%/v1}"
  if command -v curl >/dev/null 2>&1 && curl -sf --max-time 1 "$LOCAL_URL/health" >/dev/null 2>&1; then
    echo "Local Basalt Qwen 4 detected at $LOCAL_URL (provider forced to local)."
  else
    echo "WARNING: Local Basalt Qwen 4 not detected at $LOCAL_URL. Start it with: qwen-start"
    echo "PolicyGuard will use deterministic safe fallback until Basalt is reachable."
  fi
fi

if [ "$RUN_SAMPLE" -eq 1 ]; then
  echo "Preparing optional fictional sample accounts. Stop PolicyGuard before this step."
  exec node scripts/sample-data.js
fi

echo "Starting PolicyGuard. The first start compiles and deploys two contracts."
echo "Wait for the ready message, then open http://127.0.0.1:${PORT:-3000}"
echo "Keep this terminal open. Press Ctrl+C to stop safely."
exec node scripts/launch-local.js
