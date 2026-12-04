#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

TENANT_KEY="$1"
EXT_EMAIL="$2"
PROVIDER="$3"
ALIAS_EMAIL="$4"

python3 - << PYEOF
import json
from pathlib import Path

p = Path("verified_users.auto.tfvars.json")
d = json.loads(p.read_text(encoding="utf-8")) if p.exists() else {"verified_users": {}}
d["verified_users"]["${TENANT_KEY}"] = {
    "external_email": "${EXT_EMAIL}",
    "provider": "${PROVIDER}",
    "worker_name": "flareworker",
    "solution_code": "<h1>Welcome ${ALIAS_EMAIL}</h1>"
}
p.write_text(json.dumps(d, indent=2), encoding="utf-8")
PYEOF

export CLOUDFLARE_API_TOKEN=$(python3 - << 'PYEOF'
import re
from pathlib import Path
for p in [Path.home() / ".config/.wrangler/config/default.toml", Path.home() / ".wrangler/config/default.toml"]:
    if p.exists():
        m = re.search(r'oauth_token\s*=\s*"([^"]+)"', p.read_text(encoding="utf-8"))
        if m:
            print(m.group(1), end="")
            break
PYEOF
)

terraform apply -input=false -auto-approve
