# ==============================================================================
# AntiGravity Stateless Zero-PII MCP Router (gc2223.com/mcp*, /v1/*, /health)
# ==============================================================================

resource "terraform_data" "antigravity_stateless_mcp_deploy" {
  triggers_replace = [
    filesha256("${path.module}/../OrchestraAntiGravity/worker/src/worker.js"),
    filesha256("${path.module}/../OrchestraAntiGravity/worker/wrangler.toml"),
    var.cloudflare_account_id,
    var.root_domain
  ]

  provisioner "local-exec" {
    command = <<-EOT
      unset CLOUDFLARE_API_TOKEN CF_API_TOKEN
      MCP_WORKER_DIR="$HOME/gc2223_workspace/OrchestraAntiGravity/worker"
      if [ -d "$MCP_WORKER_DIR" ]; then
        cd "$MCP_WORKER_DIR"
        wrangler deploy
      fi
      CF_DIR="$HOME/gc2223_workspace/cloudflare"
      if [ -x "$CF_DIR/auto-sync-cf.sh" ]; then
        bash "$CF_DIR/auto-sync-cf.sh"
      fi
    EOT
  }
}

output "antigravity_mcp_endpoint" {
  value = "https://${var.root_domain}/mcp"
}
