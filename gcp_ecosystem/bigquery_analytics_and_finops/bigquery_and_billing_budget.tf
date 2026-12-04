# ==============================================================================
# 1. BigQuery Dataset & Partitioned Table for UCP Transactions & US LLC Tax Audit
# 2. Google Cloud Billing Budget & Pub/Sub Programmatic Notification
# ==============================================================================

variable "project_id" {
  type = string
}

variable "environment" {
  type    = string
  default = "prod"
}

variable "billing_account_id" {
  type        = string
  description = "GCP Billing Account ID (Strictly separated between Personal Sandbox and US LLC Prod)"
}

variable "monthly_budget_usd" {
  type        = string
  description = "Monthly budget cap in USD (e.g. '50' for sandbox, '1000' for US LLC prod)"
  default     = "50"
}

resource "google_bigquery_dataset" "ucp_analytics" {
  project                    = var.project_id
  dataset_id                 = "ucp_commerce_analytics_${var.environment}"
  friendly_name              = "UCP Agentic Commerce & Tax Ledger (${var.environment})"
  location                   = "US"
  delete_contents_on_destroy = false
}

resource "google_bigquery_table" "ucp_transactions" {
  project             = var.project_id
  dataset_id          = google_bigquery_dataset.ucp_analytics.dataset_id
  table_id            = "checkout_transactions"
  deletion_protection = true

  time_partitioning {
    type  = "DAY"
    field = "completed_at"
  }

  clustering = ["currency", "buyer_country", "status"]
  schema     = file("${path.module}/bq_schemas/ucp_transactions_schema.json")
}

resource "google_pubsub_topic" "billing_alerts" {
  project = var.project_id
  name    = "ucp-billing-budget-alerts-${var.environment}"
}

resource "google_billing_budget" "project_budget_guardrail" {
  billing_account = var.billing_account_id
  display_name    = "UCP Project Budget Guardrail (${var.project_id} - ${var.environment})"

  budget_filter {
    projects = ["projects/${var.project_id}"]
  }

  amount {
    specified_amount {
      currency_code = "USD"
      units         = var.monthly_budget_usd
    }
  }

  threshold_rules {
    threshold_percent = 0.5
  }
  threshold_rules {
    threshold_percent = 0.8
  }
  threshold_rules {
    threshold_percent = 1.0
  }

  all_updates_rule {
    pubsub_topic   = google_pubsub_topic.billing_alerts.id
    schema_version = "1.0"
  }
}
