resource "google_service_account" "agy_agent_sa" {
  project      = "antigravity-513415"
  account_id   = "local-agy-agent"
  display_name = "AntiGravity 2.0 ADK Agent SA"
}

locals {
  secrets = [
    "fincode-secret-key",
    "google-pay-merchant-id",
    "llc-wise-vcn-details",
    "wise-business-api-token"
  ]
}

resource "google_secret_manager_secret" "vault" {
  for_each  = toset(local.secrets)
  project   = "antigravity-513415"
  secret_id = each.key
  replication {
    auto {}
  }
}

resource "google_secret_manager_secret_version" "vault_init" {
  for_each    = google_secret_manager_secret.vault
  secret      = each.value.id
  secret_data = "initial-placeholder-key"

  lifecycle {
    ignore_changes = [secret_data]
  }
}

resource "google_secret_manager_secret_iam_member" "agy_vault_access" {
  for_each  = google_secret_manager_secret.vault
  project   = "antigravity-513415"
  secret_id = each.value.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.agy_agent_sa.email}"
}

resource "google_project_iam_member" "agy_vertex_ai" {
  project = "antigravity-513415"
  role    = "roles/aiplatform.user"
  member  = "serviceAccount:${google_service_account.agy_agent_sa.email}"
}

resource "google_apikeys_key" "ec_maps_key" {
  project      = "antigravity-513415"
  name         = "llc-ec-maps-key"
  display_name = "Maps API Key for LLC EC"
  restrictions {
    browser_key_restrictions {
      allowed_referrers = ["https://*.gc2223.com/*"]
    }
    api_targets {
      service = "places-backend.googleapis.com"
    }
    api_targets {
      service = "routes.googleapis.com"
    }
  }
}