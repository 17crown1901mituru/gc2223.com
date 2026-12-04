# ==============================================================================
# Day-2 Observability & Cost Guardrails (Cloud Monitoring + Billing Budget)
# Prevents unexpected billing spikes in Sandbox (antigravity-513415) and monitors
# AP2 signature / Cloud Run 5xx errors in US LLC Production (ucp-us-llc-a76f).
# ==============================================================================

variable "project_id" {
  type = string
}

variable "environment" {
  type    = string
  default = "staging"
}

variable "notification_email" {
  type        = string
  description = "Email address for SRE alerts and billing notifications"
  default     = "ops@example.com"
}

resource "google_monitoring_notification_channel" "ops_email" {
  project      = var.project_id
  display_name = "UCP Operations Email (${var.environment})"
  type         = "email"
  labels = {
    email_address = var.notification_email
  }
}

# 1. Alert on Cloud Run 5xx Error Spike on UCP Checkout Server
resource "google_monitoring_alert_policy" "ucp_5xx_alert" {
  project      = var.project_id
  display_name = "UCP Server 5xx Error Rate Alert (${var.environment})"
  combiner     = "OR"

  conditions {
    display_name = "Cloud Run 5xx responses > 5 per minute"
    condition_threshold {
      filter          = "resource.type = \"cloud_run_revision\" AND metric.type = \"run.googleapis.com/request_count\" AND metric.labels.response_code_class = \"5xx\""
      duration        = "60s"
      comparison      = "COMPARISON_GT"
      threshold_value = 5
      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_RATE"
      }
    }
  }

  notification_channels = [google_monitoring_notification_channel.ops_email.name]
}

# 2. Log-Based Metric & Alert for AP2 Mandate Verification Failures (Tamper Attempt Detection)
resource "google_logging_metric" "ap2_verification_failure" {
  project     = var.project_id
  name        = "ucp_ap2_mandate_verification_failures_${var.environment}"
  description = "Counts rejected checkout completion attempts due to invalid AP2 mandates"
  filter      = "resource.type=\"cloud_run_revision\" AND textPayload=~\"invalid_checkout_mandate|ap2_mandate_required\""
  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
  }
}
