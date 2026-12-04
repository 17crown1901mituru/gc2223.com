# スキル連携ワークフローガイド (`/find-skill` 準拠)

## 1. ワークスペース保存済みスキル（即時呼び出し可能）
| スキル名 | 推奨呼び出しタイミング | プロンプト例 |
| :--- | :--- | :--- |
| `get-more-perspectives` | `antigravity-513415` から `ucp-us-llc-a76f`（US LLC 本番）への移行判断時 | `/get-more-perspectives ucp-us-llc-a76fへの本番移行とAP2署名導入について5人の専門家視点でリスクと採算性を監査して` |
| `alphafold3-gcp-deploy` | Cloud Run・VPC コネクタ・PSC・IAM 最小権限設計時 | `/alphafold3-gcp-deploy のGCP CLI自動化構成を参考に、ucp-us-llc-a76fのVPCとIAM分離スクリプトを設計して` |
| `focus-my-energy` | 実装タスクの優先順位付け（高集中 vs 低負荷タスク） | `/focus-my-energy 今のエネルギー状態に合わせて、AP2暗号検証実装とTerraform変数整理のどちらから着手すべきか分類して` |
| `prep-for-meetings` | 決済プロバイダ（Stripe / Adyen / Square）やパートナーとの打ち合わせ前 | `/prep-for-meetings 明日の決済パートナーとのUCP Payment Handler連携ミーティングの準備ブリーフを作成して` |
| `generate-fresh-ideas` | UCP × WebMCP エージェントの新規ユースケース企画時 | `/generate-fresh-ideas UCPのLodging BookingとCommon Askを使った新しい旅行・ECエージェント企画を5つの切り口で出して` |

## 2. Skills CLI (`npx skills`) コマンドリファレンス
- キーワード検索: `npx skills find mcp` / `npx skills find terraform`
- グローバル導入: `npx skills add <owner/repo@skill> -g -y`
- 一括アップデート: `npx skills update`
