# Google Ads・Maps・Agent Platform・VPC・gcloud Shell・金融経理 API & MCP 統合キット

`ucp_complete_kit.zip` のスキーマ（`attribution.json`、`location_search.json`、`fulfillment.json`、`a2a_message.json`、`payment_split_payments.json`、`adjustment.json`）および `Geminiが作ったGeminiよるGeminiの為のGemini.txt` のマルチプロジェクト・US LLC 経理分離方針に完全準拠した、**6大周辺領域の REST API ＆ MCP（Model Context Protocol / OpenRPC）サーバー＆インフラ定義一式**です。

## ディレクトリ構成

```text
GoogleCloud_6大領域API_MCP統合キット/
├── README.md
├── google_ads_api_mcp/
│   ├── google_ads_ucp_service.py            # UCP Attribution (gclid) → Google Ads コンバージョン送信 & ROAS 分析 API/MCP
│   └── ads_mcp.openrpc.json                 # Google Ads × UCP OpenRPC (MCP) ツール定義
├── google_maps_platform_api_mcp/
│   ├── google_maps_ucp_service.py           # Address Validation / Places 店舗検索 / Routes 配送料・ETA 算出 API/MCP
│   └── maps_mcp.openrpc.json                # Google Maps × UCP Location/Fulfillment OpenRPC (MCP) ツール定義
├── agent_platform_a2a_mcp/
│   ├── agent_platform_gateway.py            # Gemini Enterprise Express Mode × A2A Agent Card (/.well-known/agent.json) × 統合ルーター
│   └── agent_card.json                      # A2A (Agent2Agent) 準拠 Agent Card 定義 (dev.ucp.shopping.checkout)
├── vpc_psc_network_api_mcp/
│   ├── vpc_psc_cloud_nat.tf                 # Sandbox/Prod 分離 VPC・Direct VPC Egress・PSC・固定IP Cloud NAT (PSPホワイトリスト用)
│   └── vpc_diagnostics_mcp.py               # VPC コネクタ・PSC・Cloud NAT 疎通・ファイアウォール監査 API/MCP
├── gcloud_shell_cli_mcp/
│   ├── ucp_gcloud_control_center.sh         # Cloud Shell / Termux 対話型・ワンコマンド運用シェル
│   └── gcloud_guarded_mcp.py                # ホワイトリスト制御・consequentialHint 付き gcloud 運用 MCP サーバー
├── financial_accounting_us_llc_api_mcp/
│   ├── us_llc_finance_accounting_service.py # US GAAP 複式簿記仕訳・PSP手数料消込・州別 Sales Tax Nexus 判定・GCP費用按分 API/MCP
│   └── finance_mcp.openrpc.json             # 金融・US LLC 経理 OpenRPC (MCP) ツール定義
└── unified_test_suite/
    └── run_all_6_domains_tests.py           # 全6領域の API・MCP ツール・スキーマの自動検証スクリプト
```

## ワンコマンド検証方法

```bash
python3 unified_test_suite/run_all_domains_tests.py
```
