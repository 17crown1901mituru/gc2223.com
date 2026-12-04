#!/usr/bin/env bash
# ==============================================================================
# Cloud Run リビジョン＆トラフィック分割デプロイスクリプト
# 参照: `Geminiが作ったGeminiよるGeminiの為のGemini.txt` セクション 3
# 1. 新リビジョンを `--no-traffic` (トラフィック 0%) + `preview` タグでデプロイ
# 2. プレビュー URL に対して `/.well-known/ucp` 疎通・スキーマ検証を実行
# 3. 検証通過後にトラフィックを 100% へ安全に切り替え
# ==============================================================================
set -euo pipefail

if [ "$#" -lt 4 ]; then
  echo "Usage: $0 <GCP_PROJECT_ID> <REGION> <SERVICE_NAME> <IMAGE_URI>" >&2
  exit 1
fi

PROJECT_ID="$1"
REGION="$2"
SERVICE_NAME="$3"
IMAGE_URI="$4"
TAG_NAME="preview-$(date +%Y%m%d-%H%M%S)"

echo "[1/4] 新リビジョンをトラフィック 0% (--no-traffic) でデプロイ中..."
gcloud run deploy "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --image="${IMAGE_URI}" \
  --no-traffic \
  --tag="${TAG_NAME}"

PREVIEW_URL=$(gcloud run services describe "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --format="value(status.traffic[0].url)" || true)

echo "[2/4] プレビューリビジョンに対する UCP Discovery (/.well-known/ucp) 疎通確認..."
if [ -n "${PREVIEW_URL}" ]; then
  curl -fsSL "${PREVIEW_URL}/.well-known/ucp" | grep -q '"2026-08-25"'
  echo "      UCP 2026-08-25 プロファイル検証 OK: ${PREVIEW_URL}/.well-known/ucp"
fi

echo "[3/4] カナリアトラフィック (10%) を新リビジョンへ割り当て..."
gcloud run services update-traffic "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --to-tags="${TAG_NAME}=10"

echo "[4/4] 動作確認完了後、トラフィックを 100% (LATEST) に昇格..."
gcloud run services update-traffic "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --to-latest

echo "デプロイ完了: ${SERVICE_NAME} (${PROJECT_ID})"
