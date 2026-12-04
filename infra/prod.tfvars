gcp_project_id                = "fir-gemini-34ca8"
gcp_region                    = "us-central1"
billing_account_id            = "018B56-A92768-5CE8CE"
budget_currency_code          = "JPY"
budget_amount_units           = "450"
alert_email                   = "gc2223.com@gmail.com"
operator_member               = "user:gc2223.com@gmail.com"
github_repo                   = "17crown1901mituru/gc2223-workspace"
cloud_run_deletion_protection = true
enable_strict_org_policies    = true
enable_sts_audit_logs         = true
# Skip Cloudflare resources when running GCP-only Terraform apply locally;
# CI passes CLOUDFLARE_API_TOKEN + cloudflare_account_id/zone_id when managing edge.
cloudflare_account_id         = ""
cloudflare_zone_id            = ""
