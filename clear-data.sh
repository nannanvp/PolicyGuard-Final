#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "PolicyGuard - Reset Data (Fresh Project with Only Admin Intact)"
echo
echo "WARNING: This will remove all customers, agents, policies, chat history,"
echo "         and local blockchain history in data/ (keeping .local/groq.env)."
echo "Stop PolicyGuard before running this script."
echo

AUTO_YES=0
for arg in "$@"; do
  case "$arg" in
    --yes|-y)
      AUTO_YES=1
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Usage: ./clear-data.sh [--yes|-y]" >&2
      exit 1
      ;;
  esac
done

if [ "$AUTO_YES" -ne 1 ]; then
  read -r -p "Type YES to continue: " CONFIRM
  if [ "$CONFIRM" != "YES" ]; then
    echo "Cancelled. Nothing was changed."
    exit 0
  fi
fi

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js is not installed. Node.js 22.5+ (or 24+) is required." >&2
  exit 1
fi

if ! node -e "require('node:sqlite')" >/dev/null 2>&1; then
  echo "ERROR: Node.js $(node -v) does not support node:sqlite. Node.js 22.5+ (or 24+) is required." >&2
  exit 1
fi

DATA_DIR="${POLICYGUARD_DATA:-$SCRIPT_DIR/data}"
ADMIN_PASS=""
ADMIN_FILE="$DATA_DIR/INITIAL_ADMIN.txt"

if [ -f "$ADMIN_FILE" ]; then
  ADMIN_PASS="$(sed -n 's/^Password:[[:space:]]*//p' "$ADMIN_FILE" | head -n 1 | tr -d '\r')"
fi

if [ -d "$DATA_DIR" ]; then
  rm -rf "$DATA_DIR"
fi

echo "Reinitializing fresh chains and admin account..."
POLICYGUARD_DATA="$DATA_DIR" POLICYGUARD_RESET_ADMIN_PASS="$ADMIN_PASS" node -e "
const path = require('node:path');
const { createApplication } = require('./lib/application');
(async () => {
  const dir = path.resolve(process.env.POLICYGUARD_DATA || path.join(process.cwd(), 'data'));
  const app = await createApplication({
    directory: dir,
    autoStart: false,
    adminPassword: process.env.POLICYGUARD_RESET_ADMIN_PASS || undefined
  });
  await app.close();
  console.log('Fresh project ready. Only admin account exists.');
  console.log('Admin credentials:', path.join(dir, 'INITIAL_ADMIN.txt'));
})().catch(e => { console.error(e.message); process.exit(1); });
"

echo
echo "Done! Start PolicyGuard with ./start-policyguard.sh."
