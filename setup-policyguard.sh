#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "PolicyGuard - Linux setup"
echo

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js is not installed. Install Node.js 22.5+ (with node:sqlite support) and try again." >&2
  exit 1
fi

if ! node -e "require('node:sqlite')" >/dev/null 2>&1; then
  echo "ERROR: Node.js $(node -v) does not support node:sqlite. Install Node.js 22.5+ (or 24+) and try again." >&2
  exit 1
fi

echo "Using Node.js $(node -v)"
echo "Installing dependencies..."
if [ -f package-lock.json ]; then
  npm ci || npm install
else
  npm install
fi

if [ "${1:-}" = "--sample" ]; then
  echo "Preparing optional fictional sample accounts..."
  node scripts/sample-data.js
fi

echo
echo "Setup complete! Start PolicyGuard with:"
echo "  ./start-policyguard.sh"
