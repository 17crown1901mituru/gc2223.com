# ==============================================================================
# 07_github_wif.tf — GitHub Actions 向けキーレス GCP 認証 (Workload Identity Federation)
# ==============================================================================
# 静的 JSON サービスアカウント鍵を一切発行せず、単一モノレポ
# (17crown1901mituru/gc2223-workspace) からの OIDC トークンのみを許可し、
# gc2223.com/mcp -> GitHub Actions -> Master Terraform ($0 制約) を完全サーバーレス化する。
# ==============================================================================

variable "github_monorepo" {
  description = "GitHub Actions OIDC を許可する単一モノレポ (owner/repo)"
  type        = string
  default     = "17crown1901mituru/gc2223-workspace"
}

resource "google_project_service" "github_wif_sts_api" {
  project            = var.antigravity_project_id
  service            = "sts.googleapis.com"
  disable_on_destroy = false
}

resource "google_iam_workload_identity_pool" "github_actions" {
  project                   = var.antigravity_project_id
  workload_identity_pool_id = "github-actions-pool"
  display_name              = "GitHub Actions Pool (gc2223)"
  description               = "Zero-cost keyless OIDC pool for 17crown1901mituru/gc2223-workspace"
  depends_on                = [google_project_service.github_wif_sts_api]
}

resource "google_iam_workload_identity_pool_provider" "github_oidc" {
  project                            = var.antigravity_project_id
  workload_identity_pool_id          = google_iam_workload_identity_pool.github_actions.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-oidc"
  display_name                       = "GitHub OIDC Provider"
  attribute_condition                = "assertion.repository == '${var.github_monorepo}'"

  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.actor"      = "assertion.actor"
    "attribute.repository" = "assertion.repository"
    "attribute.ref"        = "assertion.ref"
  }

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account" "github_terraform_runner" {
  project      = var.antigravity_project_id
  account_id   = "github-terraform-runner"
  display_name = "GitHub Actions Serverless Terraform Runner ($0 Control Plane)"
  depends_on   = [google_project_service.github_wif_sts_api]
}

locals {
  github_tf_runner_roles = toset([
    "roles/storage.objectAdmin",
    "roles/secretmanager.admin",
    "roles/run.admin",
    "roles/iam.serviceAccountUser",
    "roles/viewer",
  ])
}

resource "google_project_iam_member" "github_terraform_runner_roles" {
  for_each = local.github_tf_runner_roles
  project  = var.antigravity_project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.github_terraform_runner.email}"
}

resource "google_organization_iam_member" "github_tf_runner_org_folder_viewer" {
  org_id = var.org_id
  role   = "roles/resourcemanager.folderViewer"
  member = "serviceAccount:${google_service_account.github_terraform_runner.email}"
}

resource "google_organization_iam_member" "github_tf_runner_org_browser" {
  org_id = var.org_id
  role   = "roles/browser"
  member = "serviceAccount:${google_service_account.github_terraform_runner.email}"
}

locals {
  github_tf_runner_jp_roles = toset([
    "roles/viewer",
    "roles/run.admin",
    "roles/iam.serviceAccountUser",
  ])
}

resource "google_project_iam_member" "github_tf_runner_jp_roles" {
  for_each = local.github_tf_runner_jp_roles
  project  = google_project.jp_media_prod.project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.github_terraform_runner.email}"
}

resource "google_service_account_iam_member" "github_wif_binding" {
  service_account_id = google_service_account.github_terraform_runner.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github_actions.name}/attribute.repository/${var.github_monorepo}"
}

output "github_wif_provider" {
  description = "GitHub Actions google-github-actions/auth 用 workload_identity_provider"
  value       = google_iam_workload_identity_pool_provider.github_oidc.name
}

output "github_terraform_sa" {
  description = "GitHub Actions 用キーレス Terraform 実行サービスアカウント"
  value       = google_service_account.github_terraform_runner.email
}
