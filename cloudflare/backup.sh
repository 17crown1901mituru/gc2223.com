#!/usr/bin/env bash
if [ "${IN_CF_BACKUP:-0}" = "1" ]; then exit 0; fi
export IN_CF_BACKUP=1
set -euo pipefail

NO_PUSH=0
if [ "${1:-}" = "--no-push" ]; then
  NO_PUSH=1
fi

WS="${GC2223_HOME:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
CF_DIR="$WS/cloudflare"
cd "$CF_DIR"
mkdir -p backups

echo "📦 1. Exporting D1 Database (ucp-mailbox -> gzip)..."
TMP_SQL="$CF_DIR/backups/ucp-mailbox-dump.sql"
(
  cd "$CF_DIR/flareworker"
  wrangler d1 export ucp-mailbox --remote --output="$TMP_SQL"
)
gzip -9 -c "$TMP_SQL" > "$CF_DIR/backups/ucp-mailbox-dump.sql.gz"
rm -f "$TMP_SQL"

echo "🌐 2. Exporting Cloudflare DNS Records (BIND & JSON), Email Routing & Worker Routes..."
wrangler whoami > /dev/null
node -e '
const fs = require("fs");
const toml = fs.readFileSync(process.env.HOME + "/.config/.wrangler/config/default.toml", "utf8");
const token = toml.match(/oauth_token\s*=\s*"([^"]+)"/)[1];
const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };

(async () => {
  const zRes = await fetch("https://api.cloudflare.com/client/v4/zones?name=gc2223.com", { headers }).then(r => r.json());
  if (!zRes.result || !zRes.result[0]) throw new Error("Zone gc2223.com not found");
  const zoneId = zRes.result[0].id;

  const dnsJson = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/dns_records?per_page=500`, { headers }).then(r => r.json());
  if (dnsJson.result) {
    fs.writeFileSync("backups/dns-records.json", JSON.stringify(dnsJson.result, null, 2));
  }

  const dnsBind = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/dns_records/export`, { headers }).then(r => r.text());
  fs.writeFileSync("backups/dns-zonefile.bind.txt", dnsBind);

  const emailRules = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/email/routing/rules`, { headers }).then(r => r.json());
  if (emailRules.result) {
    fs.writeFileSync("backups/email-routing-rules.json", JSON.stringify(emailRules.result, null, 2));
  }

  const workerRoutes = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/workers/routes`, { headers }).then(r => r.json());
  if (workerRoutes.result) {
    fs.writeFileSync("backups/worker-routes.json", JSON.stringify(workerRoutes.result, null, 2));
  }

  console.log("   -> Saved dns-records.json, dns-zonefile.bind.txt, email-routing-rules.json, worker-routes.json");
})();
'

if [ "$NO_PUSH" -eq 0 ]; then
  echo "🔍 3. Committing & Pushing monorepo backup..."
  cd "$WS"
  git add cloudflare/
  if git diff --staged --quiet; then
    echo "✅ 変更はありません（最新状態です）"
  else
    TIMESTAMP=$(date '+%Y-%m-%d %H:%M:%S')
    git commit --no-verify -m "chore(cloudflare): auto backup (D1 + DNS + Email Rules) ${TIMESTAMP}"
    git push origin main
    echo "🚀 GitHub モノレポへのインフラバックアップが完了しました！"
  fi
fi
