variable "cloudflare_account_id" {
  description = "Cloudflare Account ID"
  type        = string
  default     = ""
}

variable "cloudflare_zone_id" {
  description = "gc2223.com の Cloudflare Zone ID"
  type        = string
  default     = ""
}

variable "cloudflare_member_role_ids" {
  description = "招待ユーザーに付与する Cloudflare ロール ID リスト"
  type        = list(string)
  default     = []
}

variable "verified_users" {
  description = "OTP承認済みの外部ユーザー定義 (key = 識別子)"
  type = map(object({
    external_email = string
    provider       = string
    worker_name    = optional(string, "flareworker")
    solution_code  = optional(string, "")
  }))
  default = {}
}

# 1. Cloudflare: <識別子>@gc2223.com のメール受信ルールを自動生成
resource "cloudflare_email_routing_rule" "user_alias" {
  for_each = var.cloudflare_zone_id != "" ? var.verified_users : {}
  zone_id  = var.cloudflare_zone_id
  name     = "tenant-alias-${each.key}"
  enabled  = true

  matchers = [{
    type  = "literal"
    field = "to"
    value = "${each.key}@${var.root_domain}"
  }]

  actions = [{
    type  = "worker"
    value = [each.value.worker_name]
  }]
}

# 2. Cloudflare: Role ID が指定されている場合のみ組織へ一括招待
resource "cloudflare_account_member" "user_invite" {
  for_each   = (var.cloudflare_account_id != "" && length(var.cloudflare_member_role_ids) > 0) ? var.verified_users : {}
  account_id = var.cloudflare_account_id
  email      = "${each.key}@${var.root_domain}"
  roles      = var.cloudflare_member_role_ids
  status     = "pending"

  depends_on = [cloudflare_email_routing_rule.user_alias]
}

# 3. GCP: 専用サービスアカウント (runner-<識別子>) の作成と最小権限バインド
resource "google_service_account" "tenant_sa" {
  for_each     = var.verified_users
  project      = google_project.jp_media_prod.project_id
  account_id   = "runner-${each.key}"
  display_name = "Tenant Runner (${each.key}@${var.root_domain} via ${each.value.provider})"
  depends_on   = [google_project_service.jp_apis]
}

resource "google_project_iam_member" "tenant_sa_roles" {
  for_each = var.verified_users
  project  = google_project.jp_media_prod.project_id
  role     = "roles/aiplatform.user"
  member   = "serviceAccount:${google_service_account.tenant_sa[each.key].email}"
}

# 4. ソリューション一式の自動展開 (solution_code 指定時のみ Cloud Run 起動)
resource "google_cloud_run_v2_service" "tenant_solution" {
  for_each            = { for k, v in var.verified_users : k => v if v.solution_code != "" }
  name                = "tenant-${replace(each.key, "_", "-")}"
  project             = google_project.jp_media_prod.project_id
  location            = var.jp_region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false

  template {
    service_account = google_service_account.tenant_sa[each.key].email
    containers {
      image   = "node:22-alpine"
      command = ["node", "-e", "require('http').createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end(process.env.CODE)}).listen(process.env.PORT||8080)"]
      env {
        name  = "CODE"
        value = each.value.solution_code
      }
      env {
        name  = "TENANT_EMAIL"
        value = "${each.key}@${var.root_domain}"
      }
    }
  }
}

resource "google_cloud_run_v2_service_iam_member" "tenant_solution_public" {
  for_each = google_cloud_run_v2_service.tenant_solution
  project  = each.value.project
  location = each.value.location
  name     = each.value.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

output "provisioned_tenants" {
  value = {
    for k, v in var.verified_users : k => {
      alias_email     = "${k}@${var.root_domain}"
      service_account = google_service_account.tenant_sa[k].email
      solution_url    = try(google_cloud_run_v2_service.tenant_solution[k].uri, "")
    }
  }
}
