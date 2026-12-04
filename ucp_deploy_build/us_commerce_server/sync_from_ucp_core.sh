#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CORE_DIR="$(cd "$SCRIPT_DIR/../../ucp_core/ucp_backend_python" && pwd)"
cp -f "$CORE_DIR/main.py" "$SCRIPT_DIR/main.py"
cp -f "$CORE_DIR/ap2_crypto.py" "$SCRIPT_DIR/ap2_crypto.py"
echo "[OK] Synced main.py & ap2_crypto.py from ucp_core/ucp_backend_python"
