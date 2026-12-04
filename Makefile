.PHONY: all check keys sync backup deploy-edge deploy-mcp deploy-cf tf-plan tf-apply skills serve-python serve-node deploy-staging deploy-prod domain-agent termux-setup setup-cloud-ci

all: check

check:
	bash run_all.sh all-checks

keys:
	python3 run_all.py --mode generate-keys

sync:
	python3 bin/gc2223-sync

backup:
	bash bin/gc2223-backup

deploy-edge:
	bash scripts/deploy-edge-mcp.sh

deploy-mcp:
	cd OrchestraAntiGravity/worker && wrangler deploy

deploy-cf:
	cd cloudflare/flareworker && wrangler deploy

tf-plan:
	cd terraform_master && terraform init && terraform plan

tf-solutions-plan:
	cd terraform_master && terraform plan \
	  -target=terraform_data.agent_sol_cf \
	  -target=terraform_data.agent_sol_gh \
	  -target=terraform_data.agent_sol_ext \
	  -target=google_cloud_run_v2_service.agent_sol \
	  -target=google_secret_manager_secret.provider_vault

tf-apply:
	cd terraform_master && terraform init && terraform apply -auto-approve

skills:
	bash run_all.sh skills

serve-python:
	bash run_all.sh serve-python

serve-node:
	bash run_all.sh serve-node

deploy-staging:
	bash run_all.sh deploy-gcp staging antigravity-513415 us-central1

deploy-prod:
	bash run_all.sh deploy-gcp prod ucp-us-llc-a76f us-central1

domain-agent:
	cd domain_agent && npx tsx agent.ts

termux-setup:
	bash scripts/termux-setup.sh

setup-cloud-ci:
	bash scripts/setup-cloud-ci.sh