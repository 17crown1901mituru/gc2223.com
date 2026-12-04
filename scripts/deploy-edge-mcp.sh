#!/usr/bin/env bash
# ==============================================================================
# scripts/deploy-edge-mcp.sh — gc2223.com エッジの無停止デプロイ＆525解消検証 (CLI専用)
# ==============================================================================
# 1. flareworker (Custom Domain: gc2223.com + Service Binding ANTIGRAVITY_MCP) を先にデプロイ
# 2. antigravity-stateless-mcp (workers_dev=true, routes=[]) をデプロイし *.workers.dev URL を取得
# 3. 競合していた旧 Zone Route (antigravity-stateless-mcp 宛) が残っていれば Cloudflare API で掃除
# 4. MCP_WORKERS_DEV_URL シークレットを自動登録（Custom Domain 側で万一 525 が出ても自動フォールバック）
# 5. /health・workers.dev/mcp・https://gc2223.com/mcp の 3 点で GitHub Actions API 疎通を検証
# ==============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
unset CLOUDFLARE_API_TOKEN CF_API_TOKEN || true

echo "=== [1/5] flareworker (gc2223.com Custom Domain + ANTIGRAVITY_MCP Service Binding) をデプロイ ==="
if [ ! -d "$ROOT_DIR/cloudflare/node_modules" ]; then
  npm --prefix "$ROOT_DIR/cloudflare" install --no-audit --no-fund
fi
(cd "$ROOT_DIR/cloudflare/flareworker" && wrangler deploy)

echo ""
echo "=== [2/5] antigravity-stateless-mcp (workers_dev=true, Zone Route競合解消) をデプロイ ==="
MCP_DEPLOY_LOG="$(mktemp)"
trap 'rm -f "$MCP_DEPLOY_LOG"' EXIT
(cd "$ROOT_DIR/OrchestraAntiGravity/worker" && wrangler deploy) | tee "$MCP_DEPLOY_LOG"

WORKERS_DEV_URL="$(sed -E 's/\x1B\[[0-9;]*[mK]//g' "$MCP_DEPLOY_LOG" | grep -Eo 'https://antigravity-stateless-mcp\.[a-zA-Z0-9-]+\.workers\.dev' | head -n 1 || true)"
echo "Detected workers.dev URL: ${WORKERS_DEV_URL:-<none>}"

echo ""
echo "=== [3/5] 残存する競合 Zone Route (script=antigravity-stateless-mcp) を確認・掃除 ==="
node -e '
const fs = require("fs");
const paths = [
  process.env.HOME + "/.config/.wrangler/config/default.toml",
  process.env.HOME + "/.wrangler/config/default.toml"
];
let token = "";
for (const p of paths) {
  if (fs.existsSync(p)) {
    const m = fs.readFileSync(p, "utf8").match(/oauth_token\s*=\s*"([^"]+)"/);
    if (m) { token = m[1]; break; }
  }
}
if (!token) { console.log("INFO: wrangler oauth_token not found; skipping route cleanup"); process.exit(0); }
const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
(async () => {
  const zRes = await fetch("https://api.cloudflare.com/client/v4/zones?name=gc2223.com", { headers }).then(r => r.json());
  const zoneId = zRes?.result?.[0]?.id;
  if (!zoneId) { console.log("WARN: gc2223.com zone not found"); return; }
  const rRes = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/workers/routes`, { headers }).then(r => r.json());
  const routes = Array.isArray(rRes?.result) ? rRes.result : [];
  const stale = routes.filter(r => r.script === "antigravity-stateless-mcp");
  console.log("Zone routes for antigravity-stateless-mcp before cleanup:", stale.length);
  for (const r of stale) {
    const del = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/workers/routes/${r.id}`, {
      method: "DELETE", headers
    }).then(x => x.json());
    console.log(`DELETE route ${r.pattern} (${r.id}):`, del.success ? "OK" : JSON.stringify(del.errors));
  }
})().catch(e => console.error("Route cleanup warn:", e.message));
'

echo ""
echo "=== [4/5] MCP_WORKERS_DEV_URL フォールバック先シークレットを登録 ==="
if [ -n "$WORKERS_DEV_URL" ]; then
  printf '%s' "$WORKERS_DEV_URL" | (cd "$ROOT_DIR/OrchestraAntiGravity/worker" && wrangler secret put MCP_WORKERS_DEV_URL)
  echo "OK: MCP_WORKERS_DEV_URL = $WORKERS_DEV_URL"
else
  echo "WARN: workers.dev URL を検出できませんでした"
fi

echo ""
echo "=== [5/5] ライブ疎通検証 (/health + workers.dev + https://gc2223.com/mcp -> GitHub Actions API) ==="
sleep 2
echo "--- GET https://gc2223.com/health ---"
curl -sS -A "AntiGravity-CLI/3.4.0" https://gc2223.com/health
echo ""

echo "--- GET https://gc2223.com/auth/providers ---"
curl -sS -A "AntiGravity-CLI/3.4.0" https://gc2223.com/auth/providers | head -c 600
echo ""

if [ -n "$WORKERS_DEV_URL" ]; then
  echo "--- POST ${WORKERS_DEV_URL}/mcp (cloud_list_workflow_runs) ---"
  curl -sS -A "AntiGravity-CLI/3.4.0" -X POST "${WORKERS_DEV_URL}/mcp" \
    -H "Content-Type: application/json" \
    -H "X-Virtual-Alias: u-112233445566@gc2223.com" \
    -d '{"jsonrpc":"2.0","id":"verify-wdev","method":"tools/call","params":{"name":"cloud_list_workflow_runs","arguments":{"limit":2}}}' | head -c 600
  echo ""
fi

echo "--- POST https://gc2223.com/mcp (cloud_list_workflow_runs) ---"
curl -sS -i -A "AntiGravity-CLI/3.4.0" -X POST https://gc2223.com/mcp \
  -H "Content-Type: application/json" \
  -H "X-Virtual-Alias: u-112233445566@gc2223.com" \
  -d '{"jsonrpc":"2.0","id":"verify-custom","method":"tools/call","params":{"name":"cloud_list_workflow_runs","arguments":{"limit":2}}}' | head -c 1200
echo ""
