# ==============================================================================
# 8. 日本側ワークロード (JP-SoleProprietor): Secret / BigQuery / Cloud Run
# ==============================================================================

resource "google_service_account" "jp_worker_sa" {
  project      = google_project.jp_media_prod.project_id
  account_id   = "ucp-jp-campaign-worker"
  display_name = "JP ASP Campaign & Settlement Worker SA"
  depends_on   = [google_project_service.jp_apis]
}

resource "google_secret_manager_secret" "jp_asp_api_keys" {
  project   = google_project.jp_media_prod.project_id
  secret_id = "ucp-jp-asp-api-credentials"
  replication {
    auto {}
  }
  depends_on = [google_project_service.jp_apis]
}

# Task 1: Secret Manager 初期バージョンを Terraform で自動投入
resource "google_secret_manager_secret_version" "jp_asp_api_keys_initial" {
  secret = google_secret_manager_secret.jp_asp_api_keys.id
  secret_data = jsonencode({
    valuecommerce_sid  = ""
    ebay_epn_campid    = ""
    impact_account_sid = ""
    cj_personal_token  = ""
  })
}

resource "google_secret_manager_secret_iam_member" "jp_worker_secret_access" {
  project   = google_project.jp_media_prod.project_id
  secret_id = google_secret_manager_secret.jp_asp_api_keys.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.jp_worker_sa.email}"
}

resource "google_bigquery_dataset" "jp_settlement_ledger" {
  project                    = google_project.jp_media_prod.project_id
  dataset_id                 = "cross_border_settlement_ledger"
  friendly_name              = "JP-US Cross-Border Netting & Conversion Ledger"
  description                = "Master Infrastructure Lease Agreement 第3条に基づく月次相殺精算・コンバージョン報酬台帳"
  location                   = var.jp_region
  delete_contents_on_destroy = false
  depends_on                 = [google_project_service.jp_apis]
}

resource "google_cloud_run_v2_service" "jp_campaign_router" {
  project  = google_project.jp_media_prod.project_id
  name     = "ucp-jp-campaign-router"
  location = var.jp_region
  ingress  = "INGRESS_TRAFFIC_ALL"

  template {
    service_account = google_service_account.jp_worker_sa.email

    scaling {
      min_instance_count = 0
      max_instance_count = 5
    }

    containers {
      image = "${var.jp_region}-docker.pkg.dev/${google_project.jp_media_prod.project_id}/${google_artifact_registry_repository.jp_containers.repository_id}/ucp-jp-campaign-router:v1"

      env {
        name  = "AFFILIATE_REDIRECT_DOMAIN"
        value = "https://${var.root_domain}"
      }
      env {
        name  = "SETTLEMENT_DATASET_ID"
        value = google_bigquery_dataset.jp_settlement_ledger.dataset_id
      }
      env {
        name  = "ORCHESTRATOR_PROJECT_ID"
        value = var.antigravity_project_id
      }
    }
  }
  depends_on = [google_project_service.jp_apis]
}

# Cloud Run の公開リダイレクトアクセス許可を Terraform で管理
resource "google_cloud_run_v2_service_iam_member" "jp_public_invoker" {
  project  = google_project.jp_media_prod.project_id
  location = var.jp_region
  name     = google_cloud_run_v2_service.jp_campaign_router.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# ==============================================================================

resource "google_bigquery_table" "jp_conversion_events" {
  project             = google_project.jp_media_prod.project_id
  dataset_id          = google_bigquery_dataset.jp_settlement_ledger.dataset_id
  table_id            = "conversion_events"
  deletion_protection = false
  schema = jsonencode([
    { name = "sub_id", type = "STRING", mode = "REQUIRED" },
    { name = "ucp_order_id", type = "STRING", mode = "NULLABLE" },
    { name = "actual_cogs_jpy", type = "FLOAT", mode = "NULLABLE" },
    { name = "confirmed_conversion_reward_jpy", type = "FLOAT", mode = "NULLABLE" },
    { name = "substantive_net_profit_jpy", type = "FLOAT", mode = "NULLABLE" },
    { name = "created_at", type = "TIMESTAMP", mode = "REQUIRED" }
  ])
}