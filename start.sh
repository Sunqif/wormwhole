#!/usr/bin/env bash
# PROJECT WORMHOLE — one-click local start (macOS / Linux)
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 18.18+ is required: https://nodejs.org/" >&2
  exit 1
fi
if [ ! -d node_modules ]; then
  echo "Installing dependencies..."
  npm install
fi
npm run dev -- --open
