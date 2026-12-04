# Gemini API & GCP Production Authentication Setup (`fir-gemini-34ca8`)

Google AI Studio 公式ドキュメント「Authentication with OAuth quickstart」および Google Cloud 公式認証ベストプラクティス（ADC / Attached Service Account / Workload Identity Federation / Service Account Impersonation / Org Policy ガードレール）に準拠した本番環境構成です。

---

## 1. GCP 本番構成（Terraform 適用済みリソース）

`infra/main.tf` + `infra/prod.tfvars`（Remote State: `gs://antigravity-513415-tfstate/fir-gemini-34ca8/infra`）により、`fir-gemini-34ca8` に以下を構築しています。

- **有効化 API**: `generativelanguage.googleapis.com`, `aiplatform.googleapis.com`, `run.googleapis.com`, `secretmanager.googleapis.com`, `sts.googleapis.com`, `iamcredentials.googleapis.com`, `iam.googleapis.com`, `orgpolicy.googleapis.com`, `billingbudgets.googleapis.com`, `monitoring.googleapis.com`, `logging.googleapis.com`, `cloudtrace.googleapis.com`, `cloudquotas.googleapis.com`, `pubsub.googleapis.com`, `workflows.googleapis.com`
- **キーレス・最小権限サービスアカウント（静的 JSON 鍵ゼロ）**:
  - `antigravity-cloudrun-runtime@fir-gemini-34ca8.iam.gserviceaccount.com` (Cloud Run `antigravity-llm-runtime` にアタッチ): `roles/aiplatform.user`, `roles/logging.logWriter`, `roles/monitoring.metricWriter`, `roles/cloudtrace.agent`, および `gemini-oauth-client-secret` 限定の `roles/secretmanager.secretAccessor`
  - `gemini-cli-operator@fir-gemini-34ca8.iam.gserviceaccount.com` (CLI/運用者のキーレス代理実行用): `roles/aiplatform.user`, `roles/serviceusage.serviceUsageConsumer`（`user:gc2223.com@gmail.com` に `roles/iam.serviceAccountTokenCreator` を付与）
  - `antigravity-gh-orchestrator@fir-gemini-34ca8.iam.gserviceaccount.com` (GitHub Actions WIF 用): `17crown1901mituru/gc2223-workspace` 限定の OIDC Workload Identity Federation (`antigravity-github-pool` / `github-actions-oidc`)
- **Organization Policy ガードレール (`projects/fir-gemini-34ca8`)**:
  - `iam.disableServiceAccountKeyCreation = true`（SA 静的鍵の作成を禁止）
  - `iam.disableServiceAccountKeyUpload = true`
  - `iam.serviceAccountKeyExposureResponse = DISABLE_KEY`
  - `iam.automaticIamGrantsForDefaultServiceAccounts = true`
  - `gcp.restrictTLSVersion`（TLS 1.0 / 1.1 を拒否）
- **監査ログ & コストガード**:
  - `sts.googleapis.com`, `iam.googleapis.com`, `aiplatform.googleapis.com`, `secretmanager.googleapis.com` の Data Access Audit Logs
  - Cloud Billing Budget（`JPY 450/月` ≒ `$0.10/日`）＋ Pub/Sub (`antigravity-budget-guard`) ＋ Email アラート (`gc2223.com@gmail.com`)

---

## 2. `client_secret.json` の発行場所（GCP コンソール手順）

> **はい、`client_secret.json` は GCP コンソール内（Google Auth platform）で発行します。**
> ※ Google は 2026年3月19日に旧 IAP OAuth Admin API を恒久廃止したため、OAuth 同意画面とクライアント ID の新規作成はコンソールから 1 回のみ実施する必要があります。

1. **Google Auth platform 同意画面の設定**:
   - URL: `https://console.cloud.google.com/auth/overview?project=fir-gemini-34ca8`
   - **Audience（対象）**:
     - 本番社内・組織限定なら **Internal**（Google Workspace 利用時）を推奨（7日リフレッシュトークン失効や「未確認アプリ」警告が出ません）。
     - 外部ユーザー向けの場合は **External** を選択し、検証中は Test users に `gc2223.com@gmail.com` を追加、本番公開時は **Publish App（本番公開 / スコープ審査）** を実施してください。
   - **Scopes（必要な場合）**: `https://www.googleapis.com/auth/generative-language.retriever`
2. **OAuth 2.0 クライアント ID の作成**:
   - URL: `https://console.cloud.google.com/auth/clients?project=fir-gemini-34ca8`
   - **Create Client** → Application type: **Desktop app**（ローカル CLI / Python ツール用）または **Web application**（Web アプリのユーザー認可フロー用）
   - ダウンロードした `client_secret_<id>.json` を `client_secret.json` にリネーム（`.gitignore` で自動除外されます）。
3. **GCP Secret Manager へ安全に格納（本番ベストプラクティス）**:
   ```bash
   bash scripts/gemini/setup-gcp-oauth-adc.sh \
     --mode oauth \
     --client-id-file ~/client_secret.json \
     --upload-secret
   ```
   これにより `client_secret.json` が `projects/fir-gemini-34ca8/secrets/gemini-oauth-client-secret` に保存され、ローカルで ADC (`--scopes='https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/generative-language.retriever'`) とクォータプロジェクト (`fir-gemini-34ca8`) の設定、および `generativelanguage.googleapis.com/v1/models` の疎通確認まで自動実行されます。

---

## 3. 本番・開発の認証モード使い分け (`scripts/gemini/auth_client.py`)

| 用途 | 推奨方式 | コマンド / コード例 |
| --- | --- | --- |
| **GCP 本番サーバー (Cloud Run / GCE / GKE)** | Attached Service Account + Vertex AI ADC（鍵・OAuthファイル不要） | `python3 scripts/gemini/auth_client.py --mode vertex --project fir-gemini-34ca8` |
| **運用者ローカル CLI（静的鍵ゼロ）** | Service Account Impersonation ADC | `bash scripts/gemini/setup-gcp-oauth-adc.sh --mode impersonate` |
| **エンドユーザー / OAuth2 (`generativelanguage.googleapis.com`)** | OAuth2 (`InstalledAppFlow` + Secret Manager / `0600` キャッシュ) | `python3 scripts/gemini/auth_client.py --mode oauth --project fir-gemini-34ca8` |
