#!/usr/bin/env bash
# ==============================================================================
# scripts/setup-cloud-ci.sh — gc2223.com/mcp -> GitHub Actions 完全クラウド実行の一括初期配線 (CLI 専用)
# ==============================================================================
# 1. Master Terraform (07_github_wif.tf) でキーレス GCP WIF を antigravity-513415 に作成
# 2. GitHub リポジトリ変数 (GCP_WIF_PROVIDER / GCP_TERRAFORM_SA) を登録
# 3. GitHub リポジトリシークレット (CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID) を登録
# 4. antigravity-stateless-mcp Worker へ GITHUB_DISPATCH_TOKEN シークレットを登録
# ==============================================================================
set -euo pipefail

REPO="${GC2223_REPO:-17crown1901mituru/gc2223.com}"
CF_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-3e877e6b21aadb5d208212e13e63b7bb}"
GCP_PROD_PROJECT="${GOOGLE_CLOUD_PROJECT:-fir-gemini-34ca8}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export CLOUDSDK_CORE_DISABLE_PROMPTS=1

SKIP_EDGE=false
SKIP_TERRAFORM_APPLY=false
for arg in "$@"; do
  case "$arg" in
    --skip-edge) SKIP_EDGE=true ;;
    --skip-terraform-apply) SKIP_TERRAFORM_APPLY=true ;;
  esac
done

echo "=== [1/6] Master Terraform キーレス WIF & IAM (07_github_wif.tf) 確認 ==="
if [ "$SKIP_TERRAFORM_APPLY" = false ]; then
  terraform -chdir="$ROOT_DIR/terraform_master" init -input=false >/dev/null
  terraform -chdir="$ROOT_DIR/terraform_master" apply -auto-approve -input=false \
    -target=google_project_service.github_wif_sts_api \
    -target=google_iam_workload_identity_pool.github_actions \
    -target=google_iam_workload_identity_pool_provider.github_oidc \
    -target=google_service_account.github_terraform_runner \
    -target=google_project_iam_member.github_terraform_runner_roles \
    -target=google_organization_iam_member.github_tf_runner_org_folder_viewer \
    -target=google_organization_iam_member.github_tf_runner_org_browser \
    -target=google_project_iam_member.github_tf_runner_jp_roles \
    -target=google_service_account_iam_member.github_wif_binding
fi

WIF_PROVIDER="$(terraform -chdir="$ROOT_DIR/terraform_master" output -raw github_wif_provider 2>/dev/null || true)"
TF_SA="$(terraform -chdir="$ROOT_DIR/terraform_master" output -raw github_terraform_sa 2>/dev/null || true)"
PROD_WIF_PROVIDER="$(terraform -chdir="$ROOT_DIR/infra" output -raw workload_identity_provider 2>/dev/null || echo 'projects/699708243842/locations/global/workloadIdentityPools/antigravity-github-pool/providers/github-actions-oidc')"
PROD_WIF_SA="$(terraform -chdir="$ROOT_DIR/infra" output -raw orchestrator_service_account_email 2>/dev/null || echo "antigravity-gh-orchestrator@${GCP_PROD_PROJECT}.iam.gserviceaccount.com")"
echo "OK: Infra WIF Provider = $PROD_WIF_PROVIDER"
echo "OK: Infra WIF SA       = $PROD_WIF_SA"

echo ""
echo "=== [2/6] GitHub Actions リポジトリ変数を設定 ($REPO) ==="
gh variable set GCP_PROJECT_ID --repo "$REPO" --body "$GCP_PROD_PROJECT"
gh variable set GCP_WIF_PROVIDER --repo "$REPO" --body "$PROD_WIF_PROVIDER"
gh variable set GCP_WIF_SERVICE_ACCOUNT --repo "$REPO" --body "$PROD_WIF_SA"
[ -n "$TF_SA" ] && gh variable set GCP_TERRAFORM_SA --repo "$REPO" --body "$TF_SA"
[ -n "$WIF_PROVIDER" ] && gh variable set GCP_MASTER_WIF_PROVIDER --repo "$REPO" --body "$WIF_PROVIDER"
gh secret set CLOUDFLARE_ACCOUNT_ID --repo "$REPO" --body "$CF_ACCOUNT_ID"
echo "OK: GCP_PROJECT_ID / GCP_WIF_PROVIDER / GCP_WIF_SERVICE_ACCOUNT / CLOUDFLARE_ACCOUNT_ID 設定完了"

echo ""
echo "=== [3/6] CLOUDFLARE_API_TOKEN シークレット確認・登録 ==="
CF_TOKEN_CLEAN="${CLOUDFLARE_API_TOKEN:-}"
if [[ "$CF_TOKEN_CLEAN" == *"<"* || "$CF_TOKEN_CLEAN" == *">"* ]]; then
  echo "WARN: プレースホルダ値のため CLOUDFLARE_API_TOKEN の上書きをスキップしました"
  CF_TOKEN_CLEAN=""
fi
if [ -n "$CF_TOKEN_CLEAN" ]; then
  printf '%s' "$CF_TOKEN_CLEAN" | gh secret set CLOUDFLARE_API_TOKEN --repo "$REPO"
  echo "OK: 環境変数 CLOUDFLARE_API_TOKEN を GitHub Secret へ登録しました"
elif gh secret list --repo "$REPO" | grep -q '^CLOUDFLARE_API_TOKEN'; then
  echo "OK: CLOUDFLARE_API_TOKEN は GitHub Secret に登録済みです"
else
  echo "INFO: CLOUDFLARE_API_TOKEN が未設定です（Terraform クラウド実行はそのまま動作します）。"
  echo "      Cloudflare Worker 自動デプロイを有効にする場合は実トークンを 1 回だけ設定してください:"
  echo "      printf '%s' \"\$REAL_CF_TOKEN\" | gh secret set CLOUDFLARE_API_TOKEN --repo $REPO"
fi

echo ""
echo "=== [4/6] gc2223.com Cloudflare Zone SSL/TLS 診断＆正規化 (Worker 525 回避) ==="
wrangler whoami >/dev/null 2>&1 || true
CF_ZONE_TOKEN="$CF_TOKEN_CLEAN" node -e '
const fs = require("fs");
let token = (process.env.CF_ZONE_TOKEN || "").trim();
if (!token) {
  for (const p of [process.env.HOME + "/.config/.wrangler/config/default.toml", process.env.HOME + "/.wrangler/config/default.toml"]) {
    if (fs.existsSync(p)) {
      const m = fs.readFileSync(p, "utf8").match(/oauth_token\s*=\s*"([^"]+)"/);
      if (m) { token = m[1]; break; }
    }
  }
}
if (!token) { console.log("INFO: no Cloudflare token found; skipping zone TLS check"); process.exit(0); }
const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
(async () => {
  const zRes = await fetch("https://api.cloudflare.com/client/v4/zones?name=gc2223.com", { headers }).then(r => r.json());
  const zoneId = zRes?.result?.[0]?.id;
  if (!zoneId) { console.log("WARN: zone gc2223.com not found"); return; }
  const keys = ["ssl", "tls_client_auth", "min_tls_version", "ciphers"];
  const current = {};
  const errs = {};
  for (const k of keys) {
    const r = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/settings/${k}`, { headers }).then(x => x.json());
    if (r?.success) current[k] = r?.result?.value;
    else errs[k] = r?.errors?.[0]?.message || "denied";
  }
  console.log("Zone TLS before:", JSON.stringify(current), Object.keys(errs).length ? "errs=" + JSON.stringify(errs) : "");
  if (current.ssl === "flexible" || current.ssl === "off") {
    const p = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/settings/ssl`, {
      method: "PATCH", headers, body: JSON.stringify({ value: "strict" })
    }).then(x => x.json());
    console.log("PATCH ssl -> strict:", p.success, p?.result?.value || p?.errors);
  }
  if (current.tls_client_auth === "on") {
    const p = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/settings/tls_client_auth`, {
      method: "PATCH", headers, body: JSON.stringify({ value: "off" })
    }).then(x => x.json());
    console.log("PATCH tls_client_auth -> off:", p.success, p?.result?.value || p?.errors);
  }
  if (Array.isArray(current.ciphers) && current.ciphers.length > 0) {
    const p = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/settings/ciphers`, {
      method: "PATCH", headers, body: JSON.stringify({ value: [] })
    }).then(x => x.json());
    console.log("PATCH ciphers -> default:", p.success, p?.errors || "ok");
  }
})().catch(e => console.error("Zone TLS check warn:", e.message));
'

echo ""
echo "=== [5/6] gc2223.com/mcp Worker へ GITHUB_DISPATCH_TOKEN を設定 ==="
if [ "$SKIP_EDGE" = true ] || ! command -v wrangler >/dev/null 2>&1; then
  echo "SKIP: wrangler 未導入または --skip-edge 指定のため Worker シークレット/デプロイをスキップしました。"
  exit 0
fi
DISPATCH_TOKEN="${GITHUB_DISPATCH_TOKEN:-$(gh auth token 2>/dev/null || true)}"
if [ -n "$DISPATCH_TOKEN" ]; then
  printf '%s' "$DISPATCH_TOKEN" | (cd "$ROOT_DIR/OrchestraAntiGravity/worker" && wrangler secret put GITHUB_DISPATCH_TOKEN)
  echo "OK: antigravity-stateless-mcp Worker へ GITHUB_DISPATCH_TOKEN を登録しました"
else
  echo "WARN: gh auth token が取得できませんでした。gh auth login 後に再実行してください。"
fi

echo ""
echo "=== [6/6] flareworker + antigravity-stateless-mcp (v3.3.1) 無停止デプロイ＆525解消検証 ==="
bash "$ROOT_DIR/scripts/deploy-edge-mcp.sh"
echo ""
echo "完了: 以降は Termux 未起動でも https://gc2223.com/mcp から cloud_run_workflow / orchestrate_operation / terraform_deploy_solution で GitHub Actions クラウド自動実行が可能です。"
