#!/usr/bin/env bash
set -euo pipefail

NO_PUSH=0
if [ "${1:-}" = "--no-push" ]; then
  NO_PUSH=1
fi

WS="${GC2223_HOME:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
TF_DIR="$WS/terraform_master"
cd "$TF_DIR"
mkdir -p backups

for P in antigravity-513415 ucp-us-llc-a76f ucp-jp-media-a76f; do
  gcloud projects get-iam-policy "$P" --format=json > "backups/gcp-iam-policy-${P}.json" 2>/dev/null || true
  gcloud secrets list --project="$P" --format=json > "backups/gcp-secrets-list-${P}.json" 2>/dev/null || true
done

gcloud storage cp \
  gs://antigravity-513415-tfstate/17crown2223-org/master/default.tfstate \
  gs://antigravity-513415-tfstate-backup/terraform.tfstate >/dev/null 2>&1 || true

if [ "$NO_PUSH" -eq 0 ]; then
  cd "$WS"
  git add terraform_master/*.tf terraform_master/*.sh terraform_master/*.json terraform_master/.gitignore terraform_master/backups/ 2>/dev/null || git add terraform_master/
  if ! git diff --cached --quiet; then
    git commit -m "chore(terraform-master): sync unified state $(date '+%F %T')" >/dev/null 2>&1
    git push origin main >/dev/null 2>&1 || true
  fi
fi