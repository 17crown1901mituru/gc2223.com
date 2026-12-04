# UCP × Gemini Enterprise × WebMCP 統合実装コードセット

`ucp_complete_kit.zip` の全ソースデータ（`Geminiが作ったGeminiよるGeminiの為のGemini.txt`、UCP `2026-08-25` [latest] および `draft` 仕様書・JSONスキーマ、Gemini Enterprise Express Mode、Chrome Prompt API / WebMCP セキュリティ指針、`payments_escape` NativeScript 決済プラグイン群）に基づく実践コード一式です。

## ディレクトリ構成

```text
実装コードセット/
├── README.md
├── skills_setup/
│   ├── install_skills.sh               # Skills CLI (npx skills) 一括導入・更新スクリプト
│   └── skills_workflow_guide.md        # 保存済みスキルと skills.sh スキルの連携運用ガイド
├── ucp_backend_python/
│   ├── pyproject.toml                  # FastAPI + ucp-sdk + cryptography 依存定義 (uv 対応)
│   ├── ap2_crypto.py                   # RFC 8785 JCS 正規化・AP2 Detached JWS 署名検証・Authority Binding 検証
│   ├── main.py                         # UCP 2026-08-25 準拠 FastAPI サーバー (/.well-known/ucp, Checkout, AP2 Complete)
│   └── Dockerfile                      # Cloud Run デプロイ用マルチステージ Dockerfile
├── ucp_backend_nodejs/
│   ├── package.json                    # Express + @ucp-js/sdk + @modelcontextprotocol/sdk v1.x 定義
│   ├── tsconfig.json                   # TypeScript 設定 (ESNext / NodeNext)
│   ├── server.ts                       # UCP 2026-08-25 準拠 Express REST サーバー (Zod スキーマ検証付き)
│   ├── mcp_server.ts                   # UCP MCP トランスポートサーバー (OpenRPC / MCP ツールバインディング)
│   └── Dockerfile                      # Cloud Run デプロイ用 Node.js 22 コンテナ定義
├── gemini_enterprise_agent/
│   ├── requirements.txt                # google-genai, httpx, pydantic
│   └── ucp_gemini_agent.py             # Gemini Enterprise Express Mode (gemini-3.8-flash) × UCP Function Calling エージェント
├── webmcp_and_mobile_payments/
│   ├── webmcp_ucp_tools.js             # Chrome WebMCP (document.modelContext.registerTool) セキュリティ準拠ツール登録
│   ├── chrome_prompt_api_client.js     # Chrome Built-in AI (LanguageModel Prompt API) ローカル意図解析クライアント
│   └── nativescript_payment_bridge.ts  # payments_escape (Google Pay / Apple Pay / Square) → UCP Token & AP2 Mandate ブリッジ
└── gcp_iac_and_cicd/
    ├── terraform/
    │   ├── main.tf                     # Cloud Run v2 + Secret Manager + VPC Connector + 最小権限 IAM 定義
    │   ├── variables.tf                # 環境変数定義
    │   ├── outputs.tf                  # 出力定義 (Cloud Run URL, Service Account)
    │   ├── staging.tfvars              # 個人検証用プロジェクト (antigravity-513415) パラメータ
    │   └── prod.tfvars                 # US LLC 本番用プロジェクト (ucp-us-llc-a76f) パラメータ
    ├── scripts/
    │   └── deploy_cloud_run_revision.sh # トラフィック 0% プレビュー検証 → 段階的 100% 昇格スクリプト
    └── github_workflows/
        └── ucp_cicd_pipeline.yml       # Sandbox 自動検証 & US LLC 本番承認ゲート付き GitHub Actions 定義
```

## クイックスタート

### 1. エージェントスキルの導入 (`skills_setup`)
```bash
bash skills_setup/install_skills.sh
```

### 2. UCP バックエンドのローカル起動 (`ucp_backend_python` または `ucp_backend_nodejs`)
- **Python (FastAPI)**:
  ```bash
  cd ucp_backend_python
  uv sync
  uv run uvicorn main:app --port 8080 --reload
  ```
- **Node.js (Express / TypeScript)**:
  ```bash
  cd ucp_backend_nodejs
  npm install
  npm start
  ```

### 3. Gemini Enterprise Express Mode エージェントの実行 (`gemini_enterprise_agent`)
```bash
cd gemini_enterprise_agent
pip install -r requirements.txt
export GEMINI_API_KEY="your-express-mode-api-key"
export UCP_SERVER_URL="https://shop.gc2223.com"
python3 ucp_gemini_agent.py
```

### 4. GCP マルチプロジェクト展開 (`gcp_iac_and_cicd`)
```bash
# 1. 個人検証環境 (antigravity-513415) への Terraform Plan & Apply
cd gcp_iac_and_cicd/terraform
terraform init
terraform plan -var-file="staging.tfvars"
terraform apply -var-file="staging.tfvars"

# 2. Cloud Run リビジョン 0% トラフィックデプロイ & プレビュー検証後の昇格
bash ../scripts/deploy_cloud_run_revision.sh antigravity-513415 us-central1 ucp-server-staging gcr.io/antigravity-513415/ucp-server:v1
```
