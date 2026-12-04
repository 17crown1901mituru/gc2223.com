# ==============================================================================
# 9. 米国側ワークロード (US-GlobalCommerce22LLC): Secret / PubSub / Cloud Run
# ==============================================================================

resource "google_service_account" "us_ucp_runner_sa" {
  project      = google_project.us_llc_prod.project_id
  account_id   = "ucp-us-commerce-runner"
  display_name = "US LLC UCP 2026-08-25 Backend Runner SA"
  depends_on   = [google_project_service.us_apis]
}

resource "google_secret_manager_secret" "us_ap2_signing_key" {
  project   = google_project.us_llc_prod.project_id
  secret_id = "ucp-ap2-signing-secret-prod"
  replication {
    auto {}
  }
  depends_on = [google_project_service.us_apis]
}

# Task 1: Termux 上で生成済みの AP2 署名秘密鍵が存在すれば Terraform から自動登録
resource "google_secret_manager_secret_version" "us_ap2_signing_key_v1" {
  secret = google_secret_manager_secret.us_ap2_signing_key.id
  secret_data = fileexists(pathexpand("~/gc2223_workspace/generated_keys/ap2_ec_p256_private.pem")) ? file(pathexpand("~/gc2223_workspace/generated_keys/ap2_ec_p256_private.pem")) : "INITIAL_PLACEHOLDER_KEY"
  lifecycle {
    ignore_changes = [secret_data]
  }
}

resource "google_secret_manager_secret_iam_member" "us_runner_secret_access" {
  project   = google_project.us_llc_prod.project_id
  secret_id = google_secret_manager_secret.us_ap2_signing_key.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.us_ucp_runner_sa.email}"
}

resource "google_pubsub_topic" "us_order_trigger_topic" {
  project    = google_project.us_llc_prod.project_id
  name       = "ucp-order-and-procurement-triggers"
  depends_on = [google_project_service.us_apis]
}

resource "google_cloud_run_v2_service" "us_ucp_commerce_server" {
  project  = google_project.us_llc_prod.project_id
  name     = "ucp-us-commerce-server"
  location = var.us_region
  ingress  = "INGRESS_TRAFFIC_ALL"

  template {
    service_account = google_service_account.us_ucp_runner_sa.email

    scaling {
      min_instance_count = 0
      max_instance_count = 10
    }

    containers {
      image = "${var.us_region}-docker.pkg.dev/${google_project.us_llc_prod.project_id}/${google_artifact_registry_repository.us_containers.repository_id}/ucp-us-commerce-server:v1"

      env {
        name  = "UCP_SPEC_VERSION"
        value = "2026-08-25"
      }
      env {
        name  = "UCP_BUSINESS_ORIGIN"
        value = "https://shop.${var.root_domain}"
      }
      env {
        name  = "ORDER_TRIGGER_PUBSUB_TOPIC"
        value = google_pubsub_topic.us_order_trigger_topic.id
      }
      env {
        name  = "COMMANDER_SERVICE_ACCOUNT"
        value = google_service_account.antigravity_commander.email
      }
    }
  }
  depends_on = [google_project_service.us_apis]
}

# UCP Discovery (/.well-known/ucp) の公開アクセス許可を Terraform で管理
resource "google_cloud_run_v2_service_iam_member" "us_public_invoker" {
  project  = google_project.us_llc_prod.project_id
  location = var.us_region
  name     = google_cloud_run_v2_service.us_ucp_commerce_server.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# ==============================================================================