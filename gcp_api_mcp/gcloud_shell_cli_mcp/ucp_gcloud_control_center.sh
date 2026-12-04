#!/usr/bin/env bash
# ==============================================================================
# UCP × GCP マルチプロジェクト Cloud Shell / Termux 統合運用コンソール
# Usage:
#   bash ucp_gcloud_control_center.sh status staging
#   bash ucp_gcloud_control_center.sh preview-deploy staging
#   bash ucp_gcloud_control_center.sh promote prod
#   bash ucp_gcloud_control_center.sh rollback prod <REVISION_NAME>
# ==============================================================================
set -euo pipefail

ACTION="${1:-status}"
ENV_MODE="${2:-staging}"
EXTRA_ARG="${3:-}"

if [ "${ENV_MODE}" = "prod" ]; then
  PROJECT_ID="ucp-us-llc-a76f"
  SERVICE_NAME="ucp-commerce-server-prod"
else
  PROJECT_ID="antigravity-513415"
  SERVICE_NAME="ucp-commerce-server-staging"
fi
REGION="us-central1"

case "${ACTION}" in
  status)
    echo "=== [${ENV_MODE}] Cloud Run Revisions & Traffic Split (${PROJECT_ID}) ==="
    gcloud run revisions list --service="${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}"
    ;;
  logs)
    echo "=== [${ENV_MODE}] Recent Cloud Run Error & AP2 Logs (${PROJECT_ID}) ==="
    gcloud logging read "resource.type=cloud_run_revision AND resource.labels.service_name=${SERVICE_NAME}" \
      --project="${PROJECT_ID}" --limit=25 --format="table(timestamp,severity,textPayload)"
    ;;
  promote)
    echo "=== [${ENV_MODE}] Promoting Latest Revision to 100% Traffic ==="
    gcloud run services update-traffic "${SERVICE_NAME}" --project="${PROJECT_ID}" --region="${REGION}" --to-latest
    ;;
  rollback)
    if [ -z "${EXTRA_ARG}" ]; then
      echo "Error: Specify target revision name for rollback." >&2
      exit 1
    fi
    echo "=== [${ENV_MODE}] Rolling back 100% traffic to ${EXTRA_ARG} ==="
    gcloud run services update-traffic "${SERVICE_NAME}" \
      --project="${PROJECT_ID}" --region="${REGION}" --to-revisions="${EXTRA_ARG}=100"
    ;;
  *)
    echo "Usage: $0 {status|logs|promote|rollback} {staging|prod} [revision_name]" >&2
    exit 1
    ;;
esac
