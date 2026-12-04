# gc2223.com Infrastructure (GlobalCommerce2223 LLC)

## 1. 新しい端末・環境での一発再構築（リストア）手順
```bash
git clone git@github.com:17crown1901mituru/gc2223-cloudflare-infra-.git ~/gc2223_workspace/cloudflare
cd ~/gc2223_workspace/cloudflare
wrangler login
./restore.sh
