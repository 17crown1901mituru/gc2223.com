# UCP エージェントコマース基盤 運用手順書 (Day-2 Runbook)

## 1. 日常リリース運用（カナリア検証 → 100% 昇格）
1. `make audit` を実行し、全5項目の適合性・暗号検証テストが PASS することを確認します。
2. `gcp_iac_and_cicd/scripts/deploy_cloud_run_revision.sh` で `--no-traffic`（トラフィック 0%）リビジョンをデプロイします。
3. プレビュー URL に対して `/checkout-sessions` の作成・AP2 署名検証を確認した後、トラフィックを 10% → 100% に昇格します。

## 2. 署名鍵の定期ローテーションと緊急失効手順
1. `make rotate-gcp-secrets GCP_PROJECT=ucp-us-llc-a76f ENV=prod` を実行し、新しい EC P-256 (`ES256`) 秘密鍵を Secret Manager の最新バージョンに追加します。
2. 生成された `generated_keys/well_known_ucp_keys.json` の公開鍵（`kid`）を `/.well-known/ucp` の `keys[]` に追加します（進行中のチェックアウトセッションが失効しないよう、旧公開鍵は最低6時間＝デフォルト Checkout TTL の間 `keys[]` に併記した後に削除します）。

## 3. 障害発生時の即時ロールバック
Cloud Run のリビジョンは不変（Immutable）として保持されているため、新リビジョンで異常が検知された場合は以下の1コマンドで即座に直前の安定リビジョンへトラフィックを 100% 戻せます：
```bash
gcloud run services update-traffic ucp-commerce-server-prod \
  --project=ucp-us-llc-a76f \
  --region=us-central1 \
  --to-revisions=<PREVIOUS_STABLE_REVISION_NAME>=100
```
