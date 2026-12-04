# ==============================================================================
# AntiGravity Pluggable Provider Vault Registry (Google ログイン起点・任意プロバイダ拡張)
# ==============================================================================
# GCP / Cloudflare / Firebase / GitHub に限定せず、Google SSO で利用する任意の無料枠
# プロバイダ (Google Workspace, Vercel, Supabase, Neon, Upstash, Groq, Notion, Resend 等)
# の認証トークン枠を GCP Secret Manager へ宣言的に登録し、local-agy-agent へ最小権限付与します。
# ==============================================================================

variable "connected_providers" {
  description = "Google ログイン起点で紐づける任意の外部無料枠プロバイダ定義マップ"
  type = map(object({
    category       = string           # e.g. workspace, hosting, database, ai, messaging, mcp
    auth_mode      = string           # e.g. google_oauth, oidc, api_token, mcp_bearer
    free_tier_note = string           # 無料枠上限メモ
    secret_id      = optional(string) # Secret Manager に確保するシークレット名 (空なら不要)
  }))
  default = {
    google_workspace = {
      category       = "workspace"
      auth_mode      = "google_oauth"
      free_tier_note = "Google Drive 15GB / Sheets / Docs / Gmail / Calendar / Apps Script (Google OAuth 共有)"
    }
  }
}

locals {
  provider_secret_ids = toset([
    for k, v in var.connected_providers :
    v.secret_id if try(v.secret_id, null) != null && try(trimspace(v.secret_id), "") != ""
  ])
}

resource "google_secret_manager_secret" "provider_vault" {
  for_each  = local.provider_secret_ids
  project   = var.antigravity_project_id
  secret_id = each.key

  replication {
    auto {}
  }

  depends_on = [google_project_service.antigravity_apis]
}

resource "google_secret_manager_secret_iam_member" "provider_vault_accessor" {
  for_each  = google_secret_manager_secret.provider_vault
  project   = var.antigravity_project_id
  secret_id = each.value.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.agy_agent_sa.email}"
}

output "connected_provider_catalog" {
  description = "Terraform Control Plane に登録済みの無料枠プロバイダ一覧"
  value       = var.connected_providers
}
