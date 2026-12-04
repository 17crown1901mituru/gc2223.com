#!/usr/bin/env bash
# ==============================================================================
# UCP Compilation 最終全体一括実行スクリプト (run_all.sh)
# 対象ディレクトリ: ucp_core / gcp_artifact / gcp_ecosystem / gcp_api_mcp
#
# 使い方:
#   bash run_all.sh all-checks                  # 全4スイート(19サブシステム)の統合検証＋鍵生成＋マスタ同期を一括実行
#   bash run_all.sh skills                      # Skills CLI (npx skills) 推奨4スキルの導入・更新
#   bash run_all.sh serve-python                # Python FastAPI UCP サーバーをローカル起動 (Port 8080)
#   bash run_all.sh serve-node                  # Node.js Express UCP サーバーをローカル起動 (Port 3000)
#   bash run_all.sh deploy-gcp staging [PROJ]   # 個人検証環境 (antigravity-513415) への全 GCP ワークフロー一括展開
#   bash run_all.sh deploy-gcp prod [PROJ]      # US LLC 本番環境 (ucp-us-llc-a76f) への全 GCP ワークフロー一括展開
# ==============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${ROOT_DIR}"

CMD="${1:-all-checks}"
ENV_MODE="${2:-staging}"
GCP_PROJECT="${3:-$([ "${ENV_MODE}" = "prod" ] && echo "ucp-us-llc-a76f" || echo "antigravity-513415")}"
REGION="${4:-us-central1}"

case "${CMD}" in
  all-checks)
    echo ">>> [1/3] 暗号鍵ペア (EC P-256 AP2 / Ed25519 RFC 9421) & Public JWK の一括生成..."
    python3 "${ROOT_DIR}/run_all.py" --mode generate-keys

    echo ">>> [2/3] カタログ & 実店舗ロケーションデータのスキーマ検証..."
    python3 "${ROOT_DIR}/run_all.py" --mode sync-data

    echo ">>> [3/3] 全4スイート (ucp_core / gcp_artifact / gcp_ecosystem / gcp_api_mcp) 統合検証..."
    python3 "${ROOT_DIR}/run_all.py" --mode all-checks
    ;;

  skills)
    echo ">>> Skills CLI (npx skills) 推奨スキル一括インストール..."
    bash "${ROOT_DIR}/ucp_core/skills_setup/install_skills.sh"
    ;;

  serve-python)
    echo ">>> UCP 2026-08-25 FastAPI サーバーを起動中 (https://shop.gc2223.com)..."
    cd "${ROOT_DIR}/ucp_core/ucp_backend_python"
    python3 -m uvicorn main:app --host 0.0.0.0 --port 8080 --reload
    ;;

  serve-node)
    echo ">>> UCP 2026-08-25 Node.js (Express) サーバーを起動中 (http://127.0.0.1:3000)..."
    cd "${ROOT_DIR}/ucp_core/ucp_backend_nodejs"
    npm install && npm start
    ;;

  deploy-gcp)
    echo "=============================================================================="
    echo "  GCP 全体一括デプロイパイプライン: ENV=${ENV_MODE} / PROJECT=${GCP_PROJECT} / REGION=${REGION}"
    echo "=============================================================================="

    echo "[Step 1/6] ローカル事前適合性監査 (全4スイート) の実行..."
    python3 "${ROOT_DIR}/run_all.py" --mode all-checks

    echo "[Step 2/6] GCP 必須 API の有効化と Artifact Registry の準備..."
    gcloud config set project "${GCP_PROJECT}"
    gcloud services enable \
      run.googleapis.com \
      secretmanager.googleapis.com \
      artifactregistry.googleapis.com \
      cloudbuild.googleapis.com \
      workflows.googleapis.com \
      aiplatform.googleapis.com \
      cloudkms.googleapis.com \
      pubsub.googleapis.com \
      cloudscheduler.googleapis.com \
      bigquery.googleapis.com \
      monitoring.googleapis.com \
      compute.googleapis.com \
      vpcaccess.googleapis.com \
      --project="${GCP_PROJECT}"

    gcloud artifacts repositories describe ucp-repo --project="${GCP_PROJECT}" --location="${REGION}" >/dev/null 2>&1 || \
      gcloud artifacts repositories create ucp-repo --project="${GCP_PROJECT}" --location="${REGION}" --repository-format=docker

    echo "[Step 3/6] AP2 & RFC 9421 署名鍵の生成と Secret Manager への登録..."
    python3 "${ROOT_DIR}/gcp_artifact/key_management_and_rfc9421/generate_and_rotate_keys.py" \
      --out-dir "${ROOT_DIR}/generated_keys" \
      --gcp-project "${GCP_PROJECT}" \
      --secret-name "ucp-ap2-signing-secret-${ENV_MODE}"

    echo "[Step 4/6] Terraform (terraform_master) による基盤・Secret Manager・Cloud Run プロビジョニング..."
    (
      cd "${ROOT_DIR}/terraform_master"
      terraform init
      terraform plan
      terraform apply -auto-approve
    )

    echo "[Step 5/6] Cloud Build によるコンテナビルド & Cloud Run トラフィック 0% プレビュー検証 -> 100% 昇格..."
    gcloud builds submit \
      --project="${GCP_PROJECT}" \
      --config="${ROOT_DIR}/ucp_core/gcp_iac_and_cicd/cloudbuild.yaml" \
      --substitutions="_ENV=${ENV_MODE},_REGION=${REGION},_REPO_NAME=ucp-repo,_SERVICE_NAME=ucp-commerce-server-${ENV_MODE}" \
      "${ROOT_DIR}"

    echo "[Step 6/6] Google Cloud Workflows (ucp-checkout-orchestrator-${ENV_MODE}) のデプロイ..."
    gcloud workflows deploy "ucp-checkout-orchestrator-${ENV_MODE}" \
      --project="${GCP_PROJECT}" \
      --location="${REGION}" \
      --source="${ROOT_DIR}/ucp_core/gcp_iac_and_cicd/workflows/ucp_checkout_orchestration.yaml"

    echo "=============================================================================="
    echo "  完了: ${GCP_PROJECT} (${ENV_MODE}) の全ワークフロー展開が完了しました！"
    echo "=============================================================================="
    ;;

  *)
    echo "Usage: bash run_all.sh {all-checks|skills|serve-python|serve-node|deploy-gcp} [staging|prod] [GCP_PROJECT_ID] [REGION]" >&2
    exit 1
    ;;
esac