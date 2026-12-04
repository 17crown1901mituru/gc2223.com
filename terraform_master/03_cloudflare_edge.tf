# ==============================================================================
# 10. Task 3: Cloud Run 独自ドメインマッピング (shop.gc2223.com / go.gc2223.com)
# ==============================================================================

resource "google_cloud_run_domain_mapping" "us_shop_domain" {
  count    = var.enable_domain_mapping ? 1 : 0
  project  = google_project.us_llc_prod.project_id
  location = var.us_region
  name     = "shop.${var.root_domain}"

  metadata {
    namespace = google_project.us_llc_prod.project_id
  }

  spec {
    route_name = google_cloud_run_v2_service.us_ucp_commerce_server.name
  }
}

resource "google_cloud_run_domain_mapping" "jp_go_domain" {
  count    = var.enable_domain_mapping ? 1 : 0
  project  = google_project.jp_media_prod.project_id
  location = var.jp_region
  name     = "go.${var.root_domain}"

  metadata {
    namespace = google_project.jp_media_prod.project_id
  }

  spec {
    route_name = google_cloud_run_v2_service.jp_campaign_router.name
  }
}

# ==============================================================================
# 11. Task 4: Terraform State クラウド保護用 GCS バケット (バージョニング有効)
# ==============================================================================

resource "google_storage_bucket" "terraform_state_vault" {
  project                     = var.antigravity_project_id
  name                        = "${var.antigravity_project_id}-tfstate"
  location                    = var.us_region
  uniform_bucket_level_access = true
  force_destroy               = false

  versioning {
    enabled = true
  }

  depends_on = [google_project_service.antigravity_apis]
}

# ==============================================================================
# 12. Task 2 自動ビルド連携: 権限確定後に専用 Cloud Build SA でコンテナをビルド・反映
# ==============================================================================

resource "terraform_data" "build_and_deploy_us_container" {
  triggers_replace = [
    filesha256("${path.module}/../ucp_deploy_build/us_commerce_server/main.py"),
    google_artifact_registry_repository.us_containers.id,
    google_service_account.us_cloudbuild_sa.id
  ]

  provisioner "local-exec" {
    command = <<-EOT
      if [ -d "$HOME/gc2223_workspace/ucp_deploy_build/us_commerce_server" ]; then
        US_IMG="${var.us_region}-docker.pkg.dev/${google_project.us_llc_prod.project_id}/ucp-containers/ucp-us-commerce-server:v1"
        (gcloud artifacts docker images describe "$US_IMG" --project="${google_project.us_llc_prod.project_id}" >/dev/null 2>&1 || gcloud builds submit "$HOME/gc2223_workspace/ucp_deploy_build/us_commerce_server" --project="${google_project.us_llc_prod.project_id}" --region="us-central1" --service-account="projects/${google_project.us_llc_prod.project_id}/serviceAccounts/ucp-us-cloudbuild-sa@${google_project.us_llc_prod.project_id}.iam.gserviceaccount.com" --default-buckets-behavior=regional-user-owned-bucket --tag="$US_IMG") && gcloud run services update "ucp-us-commerce-server" --project="${google_project.us_llc_prod.project_id}" --region="us-central1" --image="$US_IMG" --quiet
      fi
    EOT
  }

  depends_on = [
    google_project_iam_member.us_cloudbuild_custom_iam,
    google_project_iam_member.us_compute_default_build_iam,
    google_artifact_registry_repository.us_containers,
    google_cloud_run_v2_service.us_ucp_commerce_server
  ]
}

resource "terraform_data" "build_and_deploy_jp_container" {
  triggers_replace = [
    filesha256("${path.module}/../ucp_deploy_build/jp_campaign_router/main.py"),
    google_artifact_registry_repository.jp_containers.id,
    google_service_account.jp_cloudbuild_sa.id
  ]

  provisioner "local-exec" {
    command = <<-EOT
      if [ -d "$HOME/gc2223_workspace/ucp_deploy_build/jp_campaign_router" ]; then
        JP_IMG="${var.jp_region}-docker.pkg.dev/${google_project.jp_media_prod.project_id}/ucp-containers/ucp-jp-campaign-router:v1"
        (gcloud artifacts docker images describe "$JP_IMG" --project="${google_project.jp_media_prod.project_id}" >/dev/null 2>&1 || gcloud builds submit "$HOME/gc2223_workspace/ucp_deploy_build/jp_campaign_router" --project="${google_project.jp_media_prod.project_id}" --region="asia-northeast1" --service-account="projects/${google_project.jp_media_prod.project_id}/serviceAccounts/ucp-jp-cloudbuild-sa@${google_project.jp_media_prod.project_id}.iam.gserviceaccount.com" --default-buckets-behavior=regional-user-owned-bucket --tag="$JP_IMG") && gcloud run services update "ucp-jp-campaign-router" --project="${google_project.jp_media_prod.project_id}" --region="asia-northeast1" --image="$JP_IMG" --quiet
      fi
    EOT
  }

  depends_on = [
    google_project_iam_member.jp_cloudbuild_custom_iam,
    google_project_iam_member.jp_compute_default_build_iam,
    google_artifact_registry_repository.jp_containers,
    google_cloud_run_v2_service.jp_campaign_router
  ]
}

# ==============================================================================
# 12.5 Cloudflare Edge Custom Domains (shop / go) & GitHub/GCS 自動同期の宣言的統合
# ==============================================================================

resource "terraform_data" "cloudflare_edge_and_backup_sync" {
  triggers_replace = [
    filesha256("${path.module}/../cloudflare/flareworker/src/index.ts"), filesha256("${path.module}/../ucp_deploy_build/us_commerce_server/main.py"), filesha256("${path.module}/../ucp_deploy_build/jp_campaign_router/main.py"),
    google_cloud_run_v2_service.us_ucp_commerce_server.uri,
    google_cloud_run_v2_service.jp_campaign_router.uri,
    var.root_domain,
    var.enable_domain_mapping
  ]

  provisioner "local-exec" {
    command = <<-EOT
      unset CLOUDFLARE_API_TOKEN CF_API_TOKEN
      CF_DIR="$HOME/gc2223_workspace/cloudflare"
      if [ -d "$CF_DIR/flareworker" ]; then
        cd "$CF_DIR/flareworker"
        US_URI="${google_cloud_run_v2_service.us_ucp_commerce_server.uri}" \
        JP_URI="${google_cloud_run_v2_service.jp_campaign_router.uri}" \
        node -e '
          const fs = require("fs");
          let code = fs.readFileSync("src/index.ts", "utf8");
          code = code.replace(/https:\/\/ucp-us-commerce-server-[a-z0-9-]+\.a\.run\.app/g, process.env.US_URI);
          code = code.replace(/https:\/\/ucp-jp-campaign-router-[a-z0-9-]+\.a\.run\.app/g, process.env.JP_URI);
          fs.writeFileSync("src/index.ts", code);
        '
        wrangler deploy
        cd "$CF_DIR" && bash ./auto-sync-cf.sh
      fi
      AGY_BACKUP="$HOME/gc2223_workspace/terraform_master/backup-gcp.sh"
      if [ -x "$AGY_BACKUP" ]; then
        bash "$AGY_BACKUP"
      fi
    EOT
  }

  depends_on = [
    terraform_data.build_and_deploy_us_container,
    terraform_data.build_and_deploy_jp_container
  ]
}

# ==============================================================================
# 13. 出力値 (Outputs)
# ==============================================================================

output "terraform_parent_folder_id" {
  value = google_folder.terraform_root.folder_id
}

output "jp_folder_id" {
  value = google_folder.jp_sole_proprietor.folder_id
}

output "us_folder_id" {
  value = google_folder.us_llc.folder_id
}

output "jp_project_id" {
  value = google_project.jp_media_prod.project_id
}

output "us_project_id" {
  value = google_project.us_llc_prod.project_id
}

output "antigravity_commander_service_account" {
  value = google_service_account.antigravity_commander.email
}

output "jp_campaign_router_url" {
  value = google_cloud_run_v2_service.jp_campaign_router.uri
}

output "us_ucp_commerce_server_url" {
  value = google_cloud_run_v2_service.us_ucp_commerce_server.uri
}

output "terraform_state_bucket" {
  value = google_storage_bucket.terraform_state_vault.url
}