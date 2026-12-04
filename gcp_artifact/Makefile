# ==============================================================================
# UCP Agentic Commerce Day-2 Operations Makefile
# ==============================================================================
.PHONY: help generate-keys sync-data audit local-up local-down rotate-gcp-secrets

PYTHON ?= python3
GCP_PROJECT ?= antigravity-513415
ENV ?= staging

help:
	@echo "使用可能な運用コマンド:"
	@echo "  make generate-keys       - AP2 (ES256) & RFC 9421 (Ed25519) 鍵ペアと JWK を生成"
	@echo "  make sync-data           - 商品カタログと店舗ロケーションの JSON スキーマ検証・同期を実行"
	@echo "  make audit               - UCP 2026-08-25 プロトコル適合性 & セキュリティ自動監査を実行"
	@echo "  make rotate-gcp-secrets  - 新しい署名鍵を生成し GCP Secret Manager に新バージョンとして登録"
	@echo "  make local-up            - Docker Compose でローカル検証環境を一括起動"
	@echo "  make local-down          - ローカル検証環境を停止"

generate-keys:
	$(PYTHON) key_management_and_rfc9421/generate_and_rotate_keys.py --out-dir ./generated_keys

sync-data:
	$(PYTHON) persistence_and_catalog_sync/sync_catalog_and_locations.py \
		--catalog persistence_and_catalog_sync/sample_data/catalog_items.json \
		--locations persistence_and_catalog_sync/sample_data/retail_locations.json \
		--dry-run

audit:
	$(PYTHON) conformance_and_security_audit/ucp_conformance_runner.py --self-test

rotate-gcp-secrets:
	$(PYTHON) key_management_and_rfc9421/generate_and_rotate_keys.py \
		--out-dir ./generated_keys \
		--gcp-project $(GCP_PROJECT) \
		--secret-name ucp-ap2-signing-secret-$(ENV)

local-up:
	docker compose -f docker-compose.local.yml up --build -d

local-down:
	docker compose -f docker-compose.local.yml down
