# ==============================================================================
# Google Cloud VPC, Serverless VPC Access, Cloud NAT (Static Outbound IP), & PSC
# Grounded in `Geminiが作ったGeminiよるGeminiの為のGemini.txt` & `alphafold3-gcp-deploy`:
# - Isolates network topology per project (`antigravity-513415` vs `ucp-us-llc-a76f`)
# - Assigns a static external IP via Cloud NAT so Payment Providers (Stripe/Adyen)
#   can IP-allowlist outbound requests from our Cloud Run UCP server.
# ==============================================================================

variable "project_id" {
  type = string
}

variable "environment" {
  type    = string
  default = "prod"
}

variable "region" {
  type    = string
  default = "us-central1"
}

resource "google_compute_network" "ucp_vpc" {
  project                 = var.project_id
  name                    = "ucp-isolated-vpc-${var.environment}"
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "ucp_subnet" {
  project                  = var.project_id
  name                     = "ucp-primary-subnet-${var.environment}"
  ip_cidr_range            = var.environment == "prod" ? "10.20.0.0/24" : "10.10.0.0/24"
  region                   = var.region
  network                  = google_compute_network.ucp_vpc.id
  private_ip_google_access = true
}

# Static External IP for PSP (Stripe / Adyen / Worldpay) Webhook & API Allowlisting
resource "google_compute_address" "ucp_nat_static_ip" {
  project = var.project_id
  name    = "ucp-psp-allowlist-ip-${var.environment}"
  region  = var.region
}

resource "google_compute_router" "ucp_router" {
  project = var.project_id
  name    = "ucp-cloud-router-${var.environment}"
  region  = var.region
  network = google_compute_network.ucp_vpc.id
}

resource "google_compute_router_nat" "ucp_nat" {
  project                            = var.project_id
  name                               = "ucp-cloud-nat-${var.environment}"
  router                             = google_compute_router.ucp_router.name
  region                             = var.region
  nat_ip_allocate_option             = "MANUAL_ONLY"
  nat_ips                            = [google_compute_address.ucp_nat_static_ip.self_link]
  source_subnetwork_ip_ranges_to_nat = "ALL_SUBNETWORKS_ALL_IP_RANGES"
}

# Serverless VPC Access Connector for Cloud Run -> VPC Egress
resource "google_vpc_access_connector" "ucp_connector" {
  project        = var.project_id
  name           = "ucp-vpc-conn-${var.environment}"
  region         = var.region
  network        = google_compute_network.ucp_vpc.name
  ip_cidr_range  = var.environment == "prod" ? "10.20.8.0/28" : "10.10.8.0/28"
  min_instances  = 2
  max_instances  = var.environment == "prod" ? 10 : 3
}
