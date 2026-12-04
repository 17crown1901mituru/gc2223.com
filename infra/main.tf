# infra/main.tf — AntiGravity Keyless, Zero-Log-Leak Declarative Infrastructure
# Aligned with Google Cloud IAM Best Practices:
# - Workload Identity Federation (WIF) for CI/CD & agents (no user-managed SA keys)
# - Dedicated attached Service Account per workload (non-repudiation)
# - Workforce Identity Federation reserved for human sign-in + STS quota monitoring
# - No secrets persisted in tfstate or Secret Manager for SA key rotation

terraform {
  required_version = ">= 1.9.0"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 4.40"
    }
  }
}

variable "gcp_project_id" {
  type    = string
  default = "fir-gemini-34ca8"
}

variable "gcp_region" {
  type    = string
  default = "us-central1"
}

variable "billing_account_id" {
  type    = string
  default = "018B56-A92768-5CE8CE"
}

variable "budget_currency_code" {
  type        = string
  default     = "JPY"
  description = "Must match the linked Cloud Billing account currency (e.g. JPY or USD)."
}

variable "budget_amount_units" {
  type        = string
  default     = "450"
  description = "Monthly budget threshold amount in budget_currency_code (~$3/mo / ~$0.10/day)."
}

variable "alert_email" {
  type    = string
  default = "gc2223.com@gmail.com"
}

variable "operator_member" {
  type        = string
  default     = "user:gc2223.com@gmail.com"
  description = "IAM principal allowed to impersonate the CLI operator SA and manage OAuth client secrets."
}

variable "cloudflare_account_id" {
  type    = string
  default = "3e877e6b21aadb5d208212e13e63b7bb"
}

variable "cloudflare_zone_id" {
  type    = string
  default = ""
}

variable "domain_name" {
  type    = string
  default = "gc2223.com"
}

variable "worker_name" {
  type    = string
  default = "antigravity-stateless-mcp"
}

variable "budget_hook_url" {
  type    = string
  default = "https://gc2223.com/v1/gcp-budget-hook"
}

variable "gcp_region_cfe_score" {
  type    = number
  default = 0.72
}

variable "github_repo" {
  type        = string
  default     = "17crown1901mituru/gc2223-workspace"
  description = "Primary GitHub repository allowed via Workload Identity Federation."
}

variable "additional_github_repos" {
  type        = list(string)
  default     = ["17crown1901mituru/gc2223.com"]
  description = "Additional GitHub repositories allowed via Workload Identity Federation."
}

variable "llm_container_image" {
  type    = string
  default = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "cloud_run_deletion_protection" {
  type        = bool
  default     = false
  description = "Set true in production to guard Cloud Run v2 against accidental deletion."
}

variable "enable_strict_org_policies" {
  type        = bool
  default     = false
  description = "Set true when orgpolicy.googleapis.com admin permissions are granted to disable SA key creation/upload, enforce key exposure response, and require TLS 1.2+."
}

variable "restrict_global_endpoints" {
  type        = bool
  default     = false
  description = "Set true to enforce constraints/gcp.restrictEndpointUsage."
}

variable "enable_sts_audit_logs" {
  type        = bool
  default     = true
  description = "Enable Data Access Audit Logs on STS and IAM Credentials APIs for Workforce/Workload Identity traceability."
}

variable "enable_workforce_quota_alert" {
  type        = bool
  default     = false
  description = "Set true when organization-level Workforce Identity Federation quota monitoring is enabled."
}

provider "google" {
  project               = var.gcp_project_id
  region                = var.gcp_region
  user_project_override = true
  billing_project       = var.gcp_project_id
  default_labels = {
    managed_by = "terraform"
    system     = "antigravity"
    env        = "production"
  }
}

data "google_project" "current" {
  project_id = var.gcp_project_id
}

provider "cloudflare" {
  # Reads CLOUDFLARE_API_TOKEN from environment if Terraform manages Cloudflare resources
}

locals {
  required_apis = toset([
    "run.googleapis.com",
    "aiplatform.googleapis.com",
    "generativelanguage.googleapis.com",
    "secretmanager.googleapis.com",
    "workflows.googleapis.com",
    "billingbudgets.googleapis.com",
    "monitoring.googleapis.com",
    "logging.googleapis.com",
    "cloudtrace.googleapis.com",
    "cloudquotas.googleapis.com",
    "orgpolicy.googleapis.com",
    "pubsub.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "sts.googleapis.com",
    "serviceusage.googleapis.com",
    "cloudresourcemanager.googleapis.com"
  ])
  email_routes              = toset(["ci-heal", "tf", "task", "crawl"])
  r2_termux_retention_days  = 30
  r2_knowledge_archive_days = 180
}

resource "google_project_service" "apis" {
  for_each           = local.required_apis
  service            = each.value
  disable_on_destroy = false
}

# Dedicated Service Accounts per Workload (Non-repudiation; zero user-managed SA keys)
resource "google_service_account" "github_orchestrator" {
  account_id   = "antigravity-gh-orchestrator"
  display_name = "AntiGravity GitHub Keyless Orchestrator"
  depends_on   = [google_project_service.apis]
}

resource "google_service_account" "cloudrun_runtime" {
  account_id   = "antigravity-cloudrun-runtime"
  display_name = "AntiGravity Cloud Run Attached Runtime SA"
  depends_on   = [google_project_service.apis]
}

resource "google_service_account" "cli_operator" {
  account_id   = "gemini-cli-operator"
  display_name = "Gemini CLI Keyless Impersonation SA"
  depends_on   = [google_project_service.apis]
}

# Least-privilege IAM for Cloud Run attached Service Account (Vertex AI ADC + Observability)
locals {
  cloudrun_runtime_roles = toset([
    "roles/aiplatform.user",
    "roles/logging.logWriter",
    "roles/monitoring.metricWriter",
    "roles/cloudtrace.agent"
  ])
  github_orchestrator_roles = toset([
    "roles/run.admin",
    "roles/iam.serviceAccountUser",
    "roles/serviceusage.serviceUsageConsumer",
    "roles/secretmanager.viewer",
    "roles/viewer"
  ])
  cli_operator_roles = toset([
    "roles/aiplatform.user",
    "roles/serviceusage.serviceUsageConsumer"
  ])
}

resource "google_project_iam_member" "cloudrun_runtime_roles" {
  for_each = local.cloudrun_runtime_roles
  project  = var.gcp_project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.cloudrun_runtime.email}"
}

resource "google_project_iam_member" "github_orchestrator_roles" {
  for_each = local.github_orchestrator_roles
  project  = var.gcp_project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.github_orchestrator.email}"
}

resource "google_project_iam_member" "cli_operator_roles" {
  for_each = local.cli_operator_roles
  project  = var.gcp_project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.cli_operator.email}"
}

# Allow operator to impersonate cli_operator via short-lived OAuth tokens (no static JSON keys)
resource "google_service_account_iam_member" "cli_operator_impersonation" {
  service_account_id = google_service_account.cli_operator.name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = var.operator_member
}

# Secret Manager container for OAuth 2.0 client_secret.json (versions uploaded out-of-band, never in tfstate)
resource "google_secret_manager_secret" "gemini_oauth_client_secret" {
  secret_id = "gemini-oauth-client-secret"
  replication {
    auto {}
  }
  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_iam_member" "cloudrun_oauth_secret_accessor" {
  project   = var.gcp_project_id
  secret_id = google_secret_manager_secret.gemini_oauth_client_secret.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.cloudrun_runtime.email}"
}

resource "google_secret_manager_secret_iam_member" "operator_oauth_secret_manager" {
  project   = var.gcp_project_id
  secret_id = google_secret_manager_secret.gemini_oauth_client_secret.secret_id
  role      = "roles/secretmanager.secretVersionManager"
  member    = var.operator_member
}

resource "google_secret_manager_secret_iam_member" "operator_oauth_secret_accessor" {
  project   = var.gcp_project_id
  secret_id = google_secret_manager_secret.gemini_oauth_client_secret.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = var.operator_member
}

# Data Access Audit Logs for STS & IAM Credentials (traceable without storing secrets)
resource "google_project_iam_audit_config" "sts_audit" {
  count   = var.enable_sts_audit_logs ? 1 : 0
  project = var.gcp_project_id
  service = "sts.googleapis.com"

  audit_log_config {
    log_type = "ADMIN_READ"
  }
  audit_log_config {
    log_type = "DATA_READ"
  }
  audit_log_config {
    log_type = "DATA_WRITE"
  }
}

resource "google_project_iam_audit_config" "iam_audit" {
  count   = var.enable_sts_audit_logs ? 1 : 0
  project = var.gcp_project_id
  service = "iam.googleapis.com"

  audit_log_config {
    log_type = "ADMIN_READ"
  }
  audit_log_config {
    log_type = "DATA_READ"
  }
  audit_log_config {
    log_type = "DATA_WRITE"
  }
}

resource "google_project_iam_audit_config" "aiplatform_audit" {
  count   = var.enable_sts_audit_logs ? 1 : 0
  project = var.gcp_project_id
  service = "aiplatform.googleapis.com"

  audit_log_config {
    log_type = "DATA_READ"
  }
  audit_log_config {
    log_type = "DATA_WRITE"
  }
}

resource "google_project_iam_audit_config" "secretmanager_audit" {
  count   = var.enable_sts_audit_logs ? 1 : 0
  project = var.gcp_project_id
  service = "secretmanager.googleapis.com"

  audit_log_config {
    log_type = "ADMIN_READ"
  }
  audit_log_config {
    log_type = "DATA_READ"
  }
  audit_log_config {
    log_type = "DATA_WRITE"
  }
}

# Always-Free / Scale-to-Zero Cloud Run Execution Runtime with Dedicated Attached SA
resource "google_cloud_run_v2_service" "llm_runtime" {
  name                = "antigravity-llm-runtime"
  location            = var.gcp_region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = var.cloud_run_deletion_protection

  template {
    service_account = google_service_account.cloudrun_runtime.email
    scaling {
      min_instance_count = 0
      max_instance_count = 1
    }
    containers {
      image = var.llm_container_image
      resources {
        limits = {
          cpu    = "2"
          memory = "1Gi"
        }
        cpu_idle = true
      }
      env {
        name  = "GCP_PROJECT_ID"
        value = var.gcp_project_id
      }
      env {
        name  = "GCP_LOCATION"
        value = "global"
      }
      env {
        name  = "GOOGLE_GENAI_USE_VERTEXAI"
        value = "true"
      }
      env {
        name  = "OAUTH_CLIENT_SECRET_NAME"
        value = google_secret_manager_secret.gemini_oauth_client_secret.secret_id
      }
      env {
        name  = "COST_GUARD_DAILY_USD"
        value = "0.10"
      }
      env {
        name  = "REGION_CFE_SCORE"
        value = tostring(var.gcp_region_cfe_score)
      }
      env {
        name  = "LOG_RETENTION_POLICY"
        value = "ephemeral-no-secrets"
      }
    }
  }

  lifecycle {
    ignore_changes = [scaling]
  }

  depends_on = [google_project_service.apis]
}

# Pub/Sub Topic + Push Subscription to trigger SAFE_MODE circuit breaker on 90%+ budget
resource "google_pubsub_topic" "budget_alerts" {
  name       = "antigravity-budget-guard"
  depends_on = [google_project_service.apis]
}

resource "google_pubsub_topic_iam_member" "budget_alerts_publisher" {
  project = var.gcp_project_id
  topic   = google_pubsub_topic.budget_alerts.name
  role    = "roles/pubsub.publisher"
  member  = "serviceAccount:billing-budget-alert@system.gserviceaccount.com"
}

resource "google_pubsub_subscription" "budget_hook_push" {
  name  = "antigravity-budget-worker-hook"
  topic = google_pubsub_topic.budget_alerts.id

  push_config {
    push_endpoint = var.budget_hook_url
  }
}

# Email Notification Channel for Budget & Self-Heal Alerts
resource "google_monitoring_notification_channel" "email_alert" {
  display_name = "AntiGravity Alert (${var.alert_email})"
  type         = "email"
  labels = {
    email_address = var.alert_email
  }
  depends_on = [google_project_service.apis]
}

# $3/month (~$0.10/day) Budget Guard wired to Email + Pub/Sub Circuit Breaker
resource "google_billing_budget" "daily_guard" {
  count           = var.billing_account_id != "" ? 1 : 0
  billing_account = var.billing_account_id
  display_name    = "AntiGravity $0.10/day ($3/mo) Guard"

  budget_filter {
    projects = ["projects/${data.google_project.current.number}"]
  }

  amount {
    specified_amount {
      currency_code = var.budget_currency_code
      units         = var.budget_amount_units
    }
  }

  threshold_rules { threshold_percent = 0.5 }
  threshold_rules { threshold_percent = 0.9 }
  threshold_rules { threshold_percent = 1.0 }

  all_updates_rule {
    monitoring_notification_channels = [google_monitoring_notification_channel.email_alert.id]
    pubsub_topic                     = google_pubsub_topic.budget_alerts.id
  }

  depends_on = [google_pubsub_topic_iam_member.budget_alerts_publisher]
}

# Cloud Quotas 80% Saturation Alert Policy
resource "google_monitoring_alert_policy" "quota_high_usage" {
  display_name          = "AntiGravity Quota Allocation >= 80%"
  combiner              = "OR"
  notification_channels = [google_monitoring_notification_channel.email_alert.id]

  conditions {
    display_name = "Quota usage ratio >= 0.80"
    condition_monitoring_query_language {
      query    = "fetch consumer_quota :: serviceruntime.googleapis.com/quota/allocation/usage | filter resource.project_id == '${var.gcp_project_id}' | align next_older(1m) | condition val() > 0"
      duration = "300s"
      trigger {
        count = 1
      }
    }
  }

  alert_strategy {
    auto_close = "1800s"
  }

  depends_on = [google_project_service.apis]
}

# Workforce Identity Federation STS Token Exchange Quota 80% Alert
resource "google_monitoring_alert_policy" "workforce_sts_quota_alert" {
  count                 = var.enable_workforce_quota_alert ? 1 : 0
  display_name          = "AntiGravity Workforce STS Quota >= 80%"
  combiner              = "OR"
  notification_channels = [google_monitoring_notification_channel.email_alert.id]

  conditions {
    display_name = "sts.googleapis.com/workforce_requests high utilization"
    condition_monitoring_query_language {
      query    = "fetch consumer_quota :: serviceruntime.googleapis.com/quota/rate/net_usage | filter metric.quota_metric == 'sts.googleapis.com/workforce_requests' | align next_older(1m) | condition val() > 800"
      duration = "60s"
      trigger {
        count = 1
      }
    }
  }

  alert_strategy {
    auto_close = "1800s"
  }

  depends_on = [google_project_service.apis]
}

# Cloudflare R2 Bucket (Sanitized summaries & non-secret artifacts only; no raw credential logs)
resource "cloudflare_r2_bucket" "artifacts" {
  count      = var.cloudflare_account_id != "" ? 1 : 0
  account_id = var.cloudflare_account_id
  name       = "antigravity-artifacts"
  location   = "APAC"
}

# Cloudflare KV for One-Time Approvals, Termux Lease/DLQ, Rate Limits & Trace Metadata
resource "cloudflare_workers_kv_namespace" "orchestration_kv" {
  count      = var.cloudflare_account_id != "" ? 1 : 0
  account_id = var.cloudflare_account_id
  title      = "antigravity-orchestration-kv"
}

# Enable Cloudflare Email Routing on gc2223.com
resource "cloudflare_email_routing_settings" "domain_email" {
  count   = var.cloudflare_zone_id != "" ? 1 : 0
  zone_id = var.cloudflare_zone_id
  enabled = "true"
}

# Route ci-heal@, tf@, task@, crawl@gc2223.com -> Cloudflare Email Worker
resource "cloudflare_email_routing_rule" "worker_routes" {
  for_each = var.cloudflare_zone_id != "" ? local.email_routes : toset([])
  zone_id  = var.cloudflare_zone_id
  name     = "antigravity-${each.value}-router"
  enabled  = true

  matcher {
    type  = "literal"
    field = "to"
    value = "${each.value}@${var.domain_name}"
  }

  action {
    type  = "worker"
    value = [var.worker_name]
  }

  depends_on = [cloudflare_email_routing_settings.domain_email]
}

# Keyless Machine-to-Machine Auth: GitHub Actions OIDC -> GCP Workload Identity Federation
resource "google_iam_workload_identity_pool" "github_pool" {
  workload_identity_pool_id = "antigravity-github-pool"
  display_name              = "AntiGravity GitHub Actions Pool"
  depends_on                = [google_project_service.apis]
}

resource "google_iam_workload_identity_pool_provider" "github_oidc" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github_pool.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-actions-oidc"
  display_name                       = "GitHub Actions OIDC"
  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.repository" = "assertion.repository"
  }
  attribute_condition = "assertion.repository in ${jsonencode(distinct(concat([var.github_repo], var.additional_github_repos)))}"
  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account_iam_member" "wif_binding" {
  service_account_id = google_service_account.github_orchestrator.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github_pool.name}/attribute.repository/${var.github_repo}"
}

resource "google_service_account_iam_member" "wif_binding_additional" {
  for_each           = toset([for repo in var.additional_github_repos : repo if repo != var.github_repo])
  service_account_id = google_service_account.github_orchestrator.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github_pool.name}/attribute.repository/${each.value}"
}

# Org Policy Guardrails: Disable SA Key Creation/Upload, Auto-Disable Leaked Keys, TLS 1.2+
resource "google_org_policy_policy" "restrict_tls_versions" {
  count  = var.enable_strict_org_policies ? 1 : 0
  name   = "projects/${var.gcp_project_id}/policies/gcp.restrictTLSVersion"
  parent = "projects/${var.gcp_project_id}"

  spec {
    rules {
      values {
        denied_values = ["TLS_VERSION_1", "TLS_VERSION_1_1"]
      }
    }
  }

  depends_on = [google_project_service.apis]
}

resource "google_org_policy_policy" "disable_sa_key_creation" {
  count  = var.enable_strict_org_policies ? 1 : 0
  name   = "projects/${var.gcp_project_id}/policies/iam.disableServiceAccountKeyCreation"
  parent = "projects/${var.gcp_project_id}"

  spec {
    rules {
      enforce = "TRUE"
    }
  }

  depends_on = [google_project_service.apis]
}

resource "google_org_policy_policy" "disable_sa_key_upload" {
  count  = var.enable_strict_org_policies ? 1 : 0
  name   = "projects/${var.gcp_project_id}/policies/iam.disableServiceAccountKeyUpload"
  parent = "projects/${var.gcp_project_id}"

  spec {
    rules {
      enforce = "TRUE"
    }
  }

  depends_on = [google_project_service.apis]
}

resource "google_org_policy_policy" "auto_disable_exposed_sa_keys" {
  count  = var.enable_strict_org_policies ? 1 : 0
  name   = "projects/${var.gcp_project_id}/policies/iam.serviceAccountKeyExposureResponse"
  parent = "projects/${var.gcp_project_id}"

  spec {
    rules {
      values {
        allowed_values = ["DISABLE_KEY"]
      }
    }
  }

  depends_on = [google_project_service.apis]
}

resource "google_org_policy_policy" "disable_default_sa_grants" {
  count  = var.enable_strict_org_policies ? 1 : 0
  name   = "projects/${var.gcp_project_id}/policies/iam.automaticIamGrantsForDefaultServiceAccounts"
  parent = "projects/${var.gcp_project_id}"

  spec {
    rules {
      enforce = "TRUE"
    }
  }

  depends_on = [google_project_service.apis]
}

resource "google_org_policy_policy" "restrict_endpoint_usage" {
  count  = var.enable_strict_org_policies && var.restrict_global_endpoints ? 1 : 0
  name   = "projects/${var.gcp_project_id}/policies/gcp.restrictEndpointUsage"
  parent = "projects/${var.gcp_project_id}"

  spec {
    rules {
      values {
        denied_values = ["in:global"]
      }
    }
  }

  depends_on = [google_project_service.apis]
}

output "llm_runtime_url" {
  value = google_cloud_run_v2_service.llm_runtime.uri
}

output "orchestration_kv_id" {
  value = length(cloudflare_workers_kv_namespace.orchestration_kv) > 0 ? cloudflare_workers_kv_namespace.orchestration_kv[0].id : ""
}

output "workload_identity_provider" {
  value = google_iam_workload_identity_pool_provider.github_oidc.name
}

output "orchestrator_service_account_email" {
  value = google_service_account.github_orchestrator.email
}

output "cloudrun_runtime_service_account_email" {
  value = google_service_account.cloudrun_runtime.email
}

output "cli_operator_service_account_email" {
  value = google_service_account.cli_operator.email
}

output "oauth_client_secret_id" {
  value = google_secret_manager_secret.gemini_oauth_client_secret.secret_id
}
