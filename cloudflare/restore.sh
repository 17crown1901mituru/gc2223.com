#!/usr/bin/env bash
set -euo pipefail

WS="${GC2223_HOME:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
CF_DIR="$WS/cloudflare"
cd "$CF_DIR"

echo "🔄 1. パッケージのインストール..."
npm install

echo "🗄️ 2. D1 データベース (ucp-mailbox) のデータ復元..."
if [ -f "backups/ucp-mailbox-dump.sql.gz" ]; then
  TMP_SQL="$(mktemp "${TMPDIR:-/tmp}/ucp-mailbox-dump.XXXXXX.sql")"
  trap 'rm -f "$TMP_SQL"' EXIT
  gzip -dc "backups/ucp-mailbox-dump.sql.gz" > "$TMP_SQL"
  (cd "$CF_DIR/flareworker" && wrangler d1 execute ucp-mailbox --remote --file="$TMP_SQL")
elif [ -f "backups/ucp-mailbox-dump.sql" ]; then
  (cd "$CF_DIR/flareworker" && wrangler d1 execute ucp-mailbox --remote --file="$CF_DIR/backups/ucp-mailbox-dump.sql")
fi

echo "🚀 3. 現役 Cloudflare Workers の再デプロイ..."
(cd "$CF_DIR/flareworker" && wrangler deploy)
if [ -d "$CF_DIR/tantora-hub" ]; then
  (cd "$CF_DIR/tantora-hub" && wrangler deploy)
fi
if [ -d "$WS/OrchestraAntiGravity/worker" ]; then
  (cd "$WS/OrchestraAntiGravity/worker" && wrangler deploy)
fi

echo "✅ コードとデータベースの再構築が完了しました！"
echo "※ 新規環境でシークレットを再登録する場合は以下を実行してください："
echo "  wrangler secret put GOOGLE_CLIENT_ID"
echo "  wrangler secret put GOOGLE_CLIENT_SECRET"
echo "  wrangler secret put SESSION_SECRET"
echo "  wrangler secret put CF_API_TOKEN"
