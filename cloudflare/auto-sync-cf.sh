#!/usr/bin/env bash
set -euo pipefail
WS="${GC2223_HOME:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
cd "$WS"
echo "⚡ [Auto-Backup] Cloudflareソリューションの変更を検知しました..."
git pull --rebase --autostash origin main 2>/dev/null || true
if [ -x "$WS/cloudflare/backup.sh" ]; then
  bash "$WS/cloudflare/backup.sh"
fi
