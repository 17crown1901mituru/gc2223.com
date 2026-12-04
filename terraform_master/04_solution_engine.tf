# ==============================================================================
# AntiGravity Zero-Cost Solution Engine (大元 Terraform ソリューション制御盤)
# ==============================================================================
# AntiGravityAgent が設計した任意のソリューション宣言 (agent_solutions.auto.tfvars.json) を
# 無料枠バリデーション付きで宣言的に構築・更新・撤去します。
#
# 対応ターゲット (type):
#   - "gcp"               : GCP Cloud Run Always Free (min=0, cpu_idle=true, 256Mi)
#   - "cloudflare"        : Cloudflare Workers 無料枠 (10万 req/日)
#   - "standalone"        : GitHub モノレポ静的/独立ソリューション出力
#   - "workspace"         : Google Workspace (Sheets/Drive/Apps Script/Gmail) 連携定義
#   - "external_provider" : Vercel / Supabase / Neon / Upstash 等の任意外部無料枠プロバイダ定義
# ==============================================================================

variable "agent_solutions" {
  description = "AntiGravityAgent がゼロコスト運用するソリューション群の宣言マニフェスト"
  type = map(object({
    type            = string
    code            = string
    provider_name   = optional(string, "")
    description     = optional(string, "")
    zero_cost_only  = optional(bool, true)
    max_monthly_usd = optional(number, 0)
    env_secrets     = optional(list(string), [])
  }))
  default = {}

  validation {
    condition = alltrue([
      for k, v in var.agent_solutions :
      contains(["gcp", "cloudflare", "standalone", "workspace", "external_provider"], v.type)
    ])
    error_message = "agent_solutions[*].type must be one of: gcp, cloudflare, standalone, workspace, external_provider."
  }

  validation {
    condition = alltrue([
      for k, v in var.agent_solutions :
      coalesce(v.zero_cost_only, true) == true && coalesce(v.max_monthly_usd, 0) <= 0
    ])
    error_message = "Zero-cost guard: all agent_solutions must enforce zero_cost_only=true and max_monthly_usd <= 0."
  }
}

# 1. GCP Always Free ルート (Cloud Run scale-to-zero + 公開 IAM)
resource "google_cloud_run_v2_service" "agent_sol" {
  for_each            = { for k, v in var.agent_solutions : k => v if v.type == "gcp" }
  name                = "sol-${replace(each.key, "_", "-")}"
  project             = google_project.jp_media_prod.project_id
  location            = var.jp_region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false

  template {
    service_account = google_service_account.jp_worker_sa.email
    scaling {
      min_instance_count = 0
      max_instance_count = 2
    }
    containers {
      image   = "node:22-alpine"
      command = ["node", "-e", "require('http').createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end(process.env.CODE)}).listen(process.env.PORT||8080)"]
      resources {
        limits = {
          cpu    = "1"
          memory = "256Mi"
        }
        cpu_idle = true
      }
      env {
        name  = "CODE"
        value = each.value.code
      }
    }
  }
}

resource "google_cloud_run_v2_service_iam_member" "agent_sol_public" {
  for_each = google_cloud_run_v2_service.agent_sol
  project  = each.value.project
  location = each.value.location
  name     = each.value.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# 2. Cloudflare Workers 無料枠ルート (Wrangler 自動デプロイ)
resource "terraform_data" "agent_sol_cf" {
  for_each         = { for k, v in var.agent_solutions : k => v if v.type == "cloudflare" }
  triggers_replace = [each.value.code]

  provisioner "local-exec" {
    command = <<-EOT
      unset CLOUDFLARE_API_TOKEN CF_API_TOKEN
      DIR="$HOME/gc2223_workspace/cloudflare/sol_${each.key}"
      mkdir -p "$DIR"
      cat << 'EOF_W' > "$DIR/worker.js"
      export default { fetch() { return new Response(${jsonencode(each.value.code)}, { headers: { "content-type": "text/html;charset=utf-8" } }); } };
      EOF_W
      printf 'name = "sol-%s"\nmain = "worker.js"\ncompatibility_date = "2026-10-01"\nworkers_dev = true\n' "${replace(each.key, "_", "-")}" > "$DIR/wrangler.toml"
      cd "$DIR" && npx wrangler deploy
    EOT
  }
}

# 3. スタンドアロン (GitHub モノレポ静的/独立出力) ルート
resource "terraform_data" "agent_sol_gh" {
  for_each         = { for k, v in var.agent_solutions : k => v if v.type == "standalone" }
  triggers_replace = [each.value.code]

  provisioner "local-exec" {
    command = <<-EOT
      DIR="$HOME/gc2223_workspace/solutions/standalone_${each.key}"
      mkdir -p "$DIR"
      printf '%s' '${base64encode(each.value.code)}' | base64 -d > "$DIR/index.html"
      if [ -x "$HOME/gc2223_workspace/terraform_master/backup-gcp.sh" ]; then
        bash "$HOME/gc2223_workspace/terraform_master/backup-gcp.sh" --no-push
      fi
    EOT
  }
}

# 4. Google Workspace / 外部無料枠プロバイダ (Vercel / Supabase / Neon / Upstash / Apps Script 等) 宣言出力
resource "terraform_data" "agent_sol_ext" {
  for_each = {
    for k, v in var.agent_solutions : k => v
    if contains(["workspace", "external_provider"], v.type)
  }
  triggers_replace = [
    each.value.type,
    coalesce(each.value.provider_name, ""),
    each.value.code,
    join(",", coalesce(each.value.env_secrets, []))
  ]

  provisioner "local-exec" {
    command = <<-EOT
      DIR="$HOME/gc2223_workspace/solutions/${each.value.type}_${each.key}"
      mkdir -p "$DIR"
      cat << 'EOF_MANIFEST' > "$DIR/solution.manifest.json"
      ${jsonencode({
        id             = each.key
        type           = each.value.type
        provider_name  = coalesce(each.value.provider_name, each.value.type)
        description    = coalesce(each.value.description, "")
        zero_cost_only = true
        env_secrets    = coalesce(each.value.env_secrets, [])
      })}
      EOF_MANIFEST
      cat << 'EOF_PAYLOAD' > "$DIR/payload.txt"
      ${each.value.code}
      EOF_PAYLOAD
    EOT
  }
}

output "active_zero_cost_solutions" {
  description = "現在 Terraform State 配下でゼロコスト管理されているソリューション一覧"
  value = {
    for k, v in var.agent_solutions : k => {
      type          = v.type
      provider_name = coalesce(v.provider_name, v.type)
      description   = coalesce(v.description, "")
      zero_cost     = true
      endpoint = (
        v.type == "gcp"
        ? try(google_cloud_run_v2_service.agent_sol[k].uri, "")
        : ""
      )
    }
  }
}