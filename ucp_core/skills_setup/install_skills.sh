#!/usr/bin/env bash
# ==============================================================================
# Skills CLI (npx skills) セットアップ＆更新スクリプト
# 参照: user:find-skill / https://skills.sh/
# ==============================================================================
set -euo pipefail

echo "[1/4] Node.js / npx 環境の確認..."
if ! command -v npx >/dev/null 2>&1; then
  echo "エラー: npx が見つかりません。Node.js 22.20 以上をインストールしてください。" >&2
  exit 1
fi

echo "[2/4] UCP × GCP × WebMCP ワークフロー向け推奨スキルのインストール..."
# 1. Anthropic 公式 MCP サーバー設計スキル (100K+ installs)
npx skills add anthropics/skills --skill mcp-builder -y

# 2. TypeScript @modelcontextprotocol/sdk v1.x 実装スキル
npx skills add yigitkonur/skills-by-yigitkonur@build-mcp-server-sdk-v1 -y

# 3. Terraform Plan 差分・セキュリティ・ドリフト監査スキル
npx skills add jakesterns/agent-skills@terraform-plan-review -y

# 4. Vercel 公式 Web デザイン・Embedded Checkout UI 最適化スキル (100K+ installs)
npx skills add vercel-labs/agent-skills --skill web-design-guidelines -y

echo "[3/4] インストール済みスキルの状態チェック..."
npx skills check || true

echo "[4/4] 完了: スキルがプロジェクトに統合されました。"
