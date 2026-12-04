# UCP × Gemini Enterprise × WebMCP 周辺運用アーティファクト一式

`実装コードセット.zip` を実運用（ローカル検証・`antigravity-513415` サンドボックス・`ucp-us-llc-a76f` US LLC 本番環境）で継続的に稼働・監視・保守するための **Day-2 オペレーション＆周辺アーティファクトコードセット**です。

## 収録モジュール構成

```text
周辺運用アーティファクト一式/
├── README.md
├── Makefile                                         # 開発・鍵ローテーション・適合性テスト・デプロイ一括コマンド
├── .env.example                                     # 環境変数テンプレート (Sandbox / Prod 共通)
├── docker-compose.local.yml                         # ローカル検証用一括起動定義 (UCP Python + MCP Node + Firestore Emulator)
├── key_management_and_rfc9421/
│   ├── generate_and_rotate_keys.py                  # EC P-256 (AP2) / Ed25519 (RFC 9421) 鍵ペア生成・JWK Thumbprint 算出・Secret Manager ローテーション
│   └── rfc9421_http_signatures.py                   # RFC 9421 HTTP Message Signatures & RFC 9530 Content-Digest 署名・検証ミドルウェア
├── persistence_and_catalog_sync/
│   ├── firestore_and_gcs_store.py                   # Firestore セッション/冪等性ストア & GCS AP2 Mandate 証跡アーカイブアダプタ
│   ├── sync_catalog_and_locations.py                # 商品カタログ (shopping.catalog) & 実店舗/BOPIS (common.location) 同期バッチ
│   └── sample_data/
│       ├── catalog_items.json                       # 初期投入用商品マスタデータ (Minor units)
│       └── retail_locations.json                    # 初期投入用店舗・BOPIS ロケーションデータ
├── psp_webhook_and_order_lifecycle/
│   └── psp_webhook_and_order_worker.py              # Stripe/Adyen/Square 非同期 Webhook 受信・3DS Action 完了・UCP Order Lifecycle 通知ワーカー
├── conformance_and_security_audit/
│   └── ucp_conformance_runner.py                    # UCP 2026-08-25 適合性・AP2 改ざん検知・WebMCP 文字数バジェット自動監査スイート
└── observability_and_cost_guardrails/
    ├── monitoring_slo_and_budget.tf                 # Cloud Monitoring アラート (レイテンシ/AP2署名エラー) & GCP 予算アラート Terraform
    └── ops_runbook.md                               # 障害対応・鍵漏洩時緊急ローテーション・ロールバック手順書 (Runbook)
```

## クイックオペレーションコマンド (`Makefile`)

- `make generate-keys`: AP2 (`ES256`) および RFC 9421 (`Ed25519`) の本番用鍵ペアと `/.well-known/ucp` 掲載用 Public JWK を生成
- `make sync-data`: サンプル商品カタログと実店舗ロケーションデータを検証・同期
- `make audit`: UCP 2026-08-25 適合性テスト・AP2 改ざん防止テスト・WebMCP セキュリティ制約監査を実行
- `make local-up`: Docker Compose で UCP バックエンド・MCP サーバー・Firestore エミュレータを一括起動
