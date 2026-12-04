# ==============================================================================
# Event-Driven GCP Ecosystem:
# 1. Cloud Pub/Sub Topic (`ucp-order-events`) + Dead-Letter Topic (`ucp-order-events-dlq`)
# 2. Cloud Scheduler (`ucp-expired-session-sweeper`) to clean up 6-hour TTL sessions
# ==============================================================================

variable "project_id" {
  type = string
}

variable "environment" {
  type    = string
  default = "staging"
}

variable "ucp_cloud_run_url" {
  type        = string
  description = "Base URL of the deployed UCP Cloud Run service"
}

variable "invoker_service_account_email" {
  type = string
}

resource "google_pubsub_topic" "order_events_dlq" {
  project = var.project_id
  name    = "ucp-order-events-dlq-${var.environment}"
}

resource "google_pubsub_topic" "order_events" {
  project = var.project_id
  name    = "ucp-order-events-${var.environment}"
}

resource "google_pubsub_subscription" "order_fulfillment_sub" {
  project = var.project_id
  name    = "ucp-order-fulfillment-sub-${var.environment}"
  topic   = google_pubsub_topic.order_events.id

  ack_deadline_seconds = 30

  dead_letter_policy {
    dead_letter_topic     = google_pubsub_topic.order_events_dlq.id
    max_delivery_attempts = 5
  }

  retry_policy {
    minimum_backoff = "10s"
    maximum_backoff = "300s"
  }
}

# Cloud Scheduler: Runs every 15 minutes to sweep expired UCP Checkout sessions (default 6h TTL)
resource "google_cloud_scheduler_job" "checkout_ttl_sweeper" {
  project     = var.project_id
  name        = "ucp-checkout-ttl-sweeper-${var.environment}"
  description = "Sweeps expired UCP checkout sessions (expires_at < now) and releases reserved inventory"
  schedule    = "*/15 * * * *"
  time_zone   = "Etc/UTC"
  region      = "us-central1"

  http_target {
    http_method = "POST"
    uri         = "${var.ucp_cloud_run_url}/internal/tasks/sweep-expired-sessions"
    oidc_token {
      service_account_email = var.invoker_service_account_email
    }
  }
}
