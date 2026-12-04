# GCP エコシステム拡張運用キット (UCP × Gemini Enterprise × Google Cloud)

`実装コードセット.zip`（コア実装）および `周辺運用アーティファクト一式.zip`（Day-2 基本運用）を、**Google Cloud のフルエコシステム（セキュリティ・イベント駆動・データ分析・FinOps 課金防衛・Vertex AI ガバナンス）**と統合するための拡張キットです。

## 収録されている 5 大 GCP エコシステムモジュール

```text
GCPエコシステム拡張運用キット/
├── README.md
├── security_wif_and_cloud_armor/
│   ├── wif_and_cloud_armor.tf                 # キーレス GitHub OIDC (Workload Identity Federation) & Cloud Armor WAF/レート制限
│   └── cloud_kms_ap2_signer.py                # Cloud KMS (HSM) 非対称署名による秘密鍵ゼロ露出型 AP2 Detached JWS サイナー
├── event_driven_pubsub_and_scheduler/
│   ├── pubsub_eventarc_scheduler.tf           # Pub/Sub (注文イベント + DLQ) & Cloud Scheduler (6時間 TTL セッション掃除)
│   └── session_ttl_sweeper_and_dlq_worker.py  # 期限切れ Checkout の在庫引当解放スイーパー & DLQ 再処理ワーカー
├── bigquery_analytics_and_finops/
│   ├── bigquery_and_billing_budget.tf         # BigQuery データセット・テーブル定義 & GCP 請求予算アラート (50/80/100%)
│   ├── bq_schemas/
│   │   └── ucp_transactions_schema.json       # UCP 取引・AP2 検証・Gemini トークン消費ログの BigQuery スキーマ
│   ├── sql/
│   │   └── us_llc_monthly_tax_and_revenue.sql # US LLC 法人経理・州別売上税 (Minor units -> USD) 月次集計クエリ
│   └── billing_cap_killswitch.py              # 個人検証環境 (antigravity-513415) 予算超過時の Cloud Run 自動スケール制限 (無限ループ破産防止)
├── vertex_ai_extension_and_model_armor/
│   ├── vertex_ai_ucp_extension_manifest.yaml  # Vertex AI Agent Builder / Gemini Enterprise 登録用 Extension マニフェスト
│   ├── ucp_vertex_openapi_3_0.json            # Vertex AI Extensions 互換 OpenAPI 3.0 スキーマ定義
│   └── model_armor_prompt_guard.py            # Google Cloud Model Armor 連携・間接プロンプトインジェクション多層防御フィルタ
└── ecosystem_self_test/
    └── test_gcp_ecosystem_kit.py              # 全モジュールの動作・スキーマ・暗号検証を実行する統合テストスイート
```
