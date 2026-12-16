#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "PolicyGuard - Configure Groq API Key"
echo "Saves your key locally to .local/groq.env (ignored by Git)."
echo

KEY="${1:-}"
if [ -z "$KEY" ]; then
  read -r -p "Paste your Groq API key (gsk_...): " KEY
fi

# Trim surrounding whitespace and single/double quotes
KEY="$(printf '%s' "$KEY" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^["'\'']*//' -e 's/["'\'']*$//' -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"

if [ -z "$KEY" ]; then
  echo "ERROR: API key cannot be empty." >&2
  exit 1
fi

mkdir -p "$SCRIPT_DIR/.local"
ENV_FILE="$SCRIPT_DIR/.local/groq.env"
umask 077
printf 'GROQ_API_KEY=%s\n' "$KEY" > "$ENV_FILE"
chmod 600 "$ENV_FILE"

echo "Saved Groq API key to .local/groq.env."
echo "Restart PolicyGuard if it is already running so the new key takes effect."
