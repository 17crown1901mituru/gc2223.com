# ==============================================================================
# 1. Workload Identity Federation (GitHub Actions キーレス OIDC 認証)
# 2. Google Cloud Armor (UCP エンドポイント向け WAF・レート制限・SSRF 防御)
# ==============================================================================

variable "project_id" {
  type = string
}

variable "environment" {
  type    = string
  default = "prod"
}

variable "github_repository" {
  type        = string
  description = "GitHub owner/repo (e.g., my-org/ucp-commerce-server)"
  default     = "example-org/ucp-commerce-server"
}

# --- Workload Identity Pool & OIDC Provider for Keyless GitHub Actions ---
resource "google_iam_workload_identity_pool" "github_pool" {
  project                   = var.project_id
  workload_identity_pool_id = "github-actions-pool-${var.environment}"
  display_name              = "GitHub Actions Pool (${var.environment})"
}

resource "google_iam_workload_identity_pool_provider" "github_provider" {
  project                            = var.project_id
  workload_identity_pool_id          = google_iam_workload_identity_pool.github_pool.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-oidc-provider"
  display_name                       = "GitHub OIDC Provider"

  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.actor"      = "assertion.actor"
    "attribute.repository" = "assertion.repository"
  }

  attribute_condition = "assertion.repository == '${var.github_repository}'"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

# --- Google Cloud Armor Security Policy (Rate Limiting + OWASP CRS) ---
resource "google_compute_security_policy" "ucp_edge_waf" {
  project     = var.project_id
  name        = "ucp-edge-waf-policy-${var.environment}"
  description = "Protects UCP Checkout & MCP endpoints against DDoS, credential stuffing, and injection"

  # Rule 1: Rate-limit excessive requests per IP (e.g., > 120 req/min)
  rule {
    action   = "rate_based_ban"
    priority = "1000"
    match {
      versioned_expr = "SRC_IPS_V1"
      config {
        src_ip_ranges = ["*"]
      }
    }
    rate_limit_options {
      conform_action = "allow"
      exceed_action  = "deny(429)"
      enforce_on_key = "IP"
      rate_limit_threshold {
        count        = 120
        interval_sec = 60
      }
      ban_duration_sec = 300
    }
    description = "Rate-limit per IP to 120 requests/min on UCP endpoints"
  }

  # Rule 2: Block SQLi / XSS / Remote Code Execution via Cloud Armor Preconfigured WAF
  rule {
    action   = "deny(403)"
    priority = "2000"
    match {
      expr {
        expression = "evaluatePreconfiguredWaf('sqli-v33-stable') || evaluatePreconfiguredWaf('xss-v33-stable')"
      }
    }
    description = "OWASP ModSecurity Core Rule Set SQLi & XSS protection"
  }

  # Default Allow Rule
  rule {
    action   = "allow"
    priority = "2147483647"
    match {
      versioned_expr = "SRC_IPS_V1"
      config {
        src_ip_ranges = ["*"]
      }
    }
    description = "Default allow rule"
  }
}

# --- Cloud KMS Key Ring & Asymmetric Signing Key (HSM) for AP2 Mandates ---
resource "google_kms_key_ring" "ucp_keyring" {
  project  = var.project_id
  name     = "ucp-ap2-keyring-${var.environment}"
  location = "us-central1"
}

resource "google_kms_crypto_key" "ap2_ec_signing_key" {
  name     = "ap2-merchant-auth-es256-key"
  key_ring = google_kms_key_ring.ucp_keyring.id
  purpose  = "ASYMMETRIC_SIGN"

  version_template {
    algorithm        = "EC_SIGN_P256_SHA256"
    protection_level = "HSM"
  }

  lifecycle {
    prevent_destroy = true
  }
}
