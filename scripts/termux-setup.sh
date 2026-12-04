#!/usr/bin/env bash
# ==============================================================================
# Termux / Linux ローカル環境を単一モノレポ (~/gc2223_workspace) に一本化するセットアップ
#
# 使い方 (Termux 上で実行 / Private Repo 対応):
#   git clone --depth 1 git@github.com:17crown1901mituru/gc2223-workspace.git "${TMPDIR:-/tmp}/gc2223-bootstrap" \
#     && bash "${TMPDIR:-/tmp}/gc2223-bootstrap/scripts/termux-setup.sh" && rm -rf "${TMPDIR:-/tmp}/gc2223-bootstrap"
#   # または clone 済みリポ内から:
#   bash ~/gc2223_workspace/scripts/termux-setup.sh
# ==============================================================================
set -euo pipefail

REPO_SSH="git@github.com:17crown1901mituru/gc2223.com.git"
REPO_HTTPS="https://github.com/17crown1901mituru/gc2223.com.git"
TARGET_DIR="${GC2223_HOME:-$HOME/gc2223.com}"
TS="$(date '+%Y%m%d-%H%M%S')"
BACKUP_DIR=""

echo "=== [1/5] 既存ディレクトリの確認と安全な退避 ==="
if [ -d "$TARGET_DIR" ]; then
  if [ -d "$TARGET_DIR/.git" ] && git -C "$TARGET_DIR" remote get-url origin 2>/dev/null | grep -q "gc2223.com"; then
    echo "既存の単一モノレポを検出しました: $TARGET_DIR"
    git -C "$TARGET_DIR" pull --rebase --autostash origin main
  else
    BACKUP_DIR="${TARGET_DIR}.bak.${TS}"
    echo "旧ワークスペースを安全に退避します: $TARGET_DIR -> $BACKUP_DIR"
    mv "$TARGET_DIR" "$BACKUP_DIR"
  fi
fi

echo "=== [2/5] 単一モノレポのクローン ==="
if [ ! -d "$TARGET_DIR/.git" ]; then
  if ssh -T -o BatchMode=yes -o ConnectTimeout=5 git@github.com 2>&1 | grep -qi "successfully authenticated"; then
    git clone "$REPO_SSH" "$TARGET_DIR"
  else
    git clone "$REPO_HTTPS" "$TARGET_DIR"
  fi
fi

echo "=== [3/5] 非Gitローカル秘密鍵・環境ファイルの引き継ぎ ==="
if [ -n "$BACKUP_DIR" ] && [ -d "$BACKUP_DIR" ]; then
  mkdir -p "$TARGET_DIR/generated_keys"
  for f in "$BACKUP_DIR"/generated_keys/*.pem "$BACKUP_DIR"/generated_keys/*.key; do
    [ -f "$f" ] && cp -n "$f" "$TARGET_DIR/generated_keys/" && echo "  引き継ぎ: generated_keys/$(basename "$f")"
  done
  for envfile in "$BACKUP_DIR/.env" "$BACKUP_DIR/OrchestraAntiGravity/.env" "$BACKUP_DIR/OrchestraAntiGravity/debug.keystore"; do
    if [ -f "$envfile" ]; then
      rel="${envfile#"$BACKUP_DIR"/}"
      mkdir -p "$TARGET_DIR/$(dirname "$rel")"
      cp -n "$envfile" "$TARGET_DIR/$rel"
      echo "  引き継ぎ: $rel"
    fi
  done
fi

echo "=== [4/5] 実行権限・シンボリックリンク整備 ==="
chmod +x \
  "$TARGET_DIR/run_all.sh" \
  "$TARGET_DIR/bin/agw" \
  "$TARGET_DIR/bin/antigravity" \
  "$TARGET_DIR/bin/gc2223-sync" \
  "$TARGET_DIR/bin/gc2223-backup" \
  "$TARGET_DIR/bin/local-ollama" \
  "$TARGET_DIR/scripts/termux-setup.sh" \
  "$TARGET_DIR/scripts/agy_pull.py" \
  "$TARGET_DIR/terraform_master/backup-gcp.sh" \
  "$TARGET_DIR/terraform_master/provision-tenant.sh" \
  "$TARGET_DIR/cloudflare/backup.sh" \
  "$TARGET_DIR/cloudflare/auto-sync-cf.sh" \
  "$TARGET_DIR/cloudflare/restore.sh" 2>/dev/null || true

mkdir -p "$HOME/.local/bin"
ln -sf "$TARGET_DIR/bin/agw" "$HOME/.local/bin/agw"
ln -sf "$TARGET_DIR/bin/antigravity" "$HOME/.local/bin/antigravity"
ln -sf "$TARGET_DIR/AGENTS.md" "$TARGET_DIR/GEMINI.md"

# 旧ミラーキャッシュが存在すれば掃除
rm -rf "$HOME/.cache/gc2223-workspace-mirror"

echo "=== [5/5] シェル起動時のカレントディレクトリと PATH を統一 (~/.bashrc) ==="
RC_FILE="$HOME/.bashrc"
touch "$RC_FILE"
MARKER_BEGIN="# >>> gc2223-workspace unified environment >>>"
MARKER_END="# <<< gc2223-workspace unified environment <<<"

if grep -qF "$MARKER_BEGIN" "$RC_FILE"; then
  python3 - "$RC_FILE" "$MARKER_BEGIN" "$MARKER_END" <<'PY'
import sys
path, begin, end = sys.argv[1], sys.argv[2], sys.argv[3]
lines = open(path, encoding="utf-8").readlines()
out, skip = [], False
for line in lines:
    if begin in line:
        skip = True
        continue
    if end in line:
        skip = False
        continue
    if not skip:
        out.append(line)
open(path, "w", encoding="utf-8").writelines(out)
PY
fi

cat <<EOF >> "$RC_FILE"

$MARKER_BEGIN
export GC2223_HOME="$TARGET_DIR"
export PATH="\$GC2223_HOME/bin:\$PATH"
# 対話シェル起動時は常に単一モノレポをカレントにする
if [[ \$- == *i* ]] && [ -d "\$GC2223_HOME" ] && [ "\$PWD" = "\$HOME" ]; then
  cd "\$GC2223_HOME"
fi
$MARKER_END
EOF

echo ""
echo "✅ 完了しました！以下を実行して反映してください:"
echo "   source ~/.bashrc"
echo "   pwd  # -> $TARGET_DIR"
if [ -n "$BACKUP_DIR" ]; then
  echo "※ 旧ディレクトリは $BACKUP_DIR に退避済みです。問題なければ rm -rf $BACKUP_DIR で削除できます。"
fi
