# ==============================================================================
# 17crown2223-org (Organization ID: 655676624511)
# 完全統合版 Master Terraform Configuration (Tasks 1〜4 全自動・権限最適化版)
# ==============================================================================
# 本ファイル1つで以下をすべて宣言的に管理・最適化します:
#   1. フォルダ階層 (Terraform -> JP-SoleProprietor / US-GlobalCommerce22LLC)
#   2. 日米プロジェクト作成・請求ラベル分離・必須 API 一括有効化
#   3. 総指揮官 AntiGravity (antigravity-513415) の横断 IAM 指揮権配線
#   4. Cloud Build 専用カスタムサービスアカウント作成と最小権限 IAM の自動最適化
#   5. Artifact Registry 作成・Secret Manager バージョン投入・Cloud Run 公開 IAM
#   6. 独自ドメインマッピング (shop.gc2223.com / go.gc2223.com)
#   7. Terraform State 保管用バージョニング有効化 GCS バケット (antigravity-513415-tfstate)
# ==============================================================================

terraform {
  required_version = ">= 1.6.0"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = ">= 6.0.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = ">= 5.0.0"
    }
  }
}

# ==============================================================================
# 1. 変数定義 (Variables)
# ==============================================================================

variable "org_id" {
  description = "Google Cloud Organization ID (17crown2223-org)"
  type        = string
  default     = "655676624511"
}

variable "billing_account_id" {
  description = "Google Cloud 請求アカウント ID (018B56-A92768-5CE8CE)"
  type        = string
  default     = "018B56-A92768-5CE8CE"
}

variable "antigravity_folder_id" {
  description = "既存の総指揮フォルダ GC2223-AntiGravity-Infra のフォルダ ID"
  type        = string
  default     = "673037188992"
}

variable "antigravity_project_id" {
  description = "既存の総指揮エージェント用プロジェクト ID (AntiGravity)"
  type        = string
  default     = "antigravity-513415"
}

variable "firebase_project_id" {
  description = "既存のフロント・認証用プロジェクト ID (FireBaseGemini)"
  type        = string
  default     = "fir-gemini-34ca8"
}

variable "jp_project_id_prefix" {
  description = "日本個人事業主側プロジェクト ID のプレフィックス"
  type        = string
  default     = "ucp-jp-media"
}

variable "us_project_id_prefix" {
  description = "米国 LLC 側プロジェクト ID のプレフィックス"
  type        = string
  default     = "ucp-us-llc"
}

variable "jp_region" {
  description = "日本側ワークロードのデフォルトリージョン (東京)"
  type        = string
  default     = "asia-northeast1"
}

variable "us_region" {
  description = "米国 LLC 側ワークロードのデフォルトリージョン (アイオワ)"
  type        = string
  default     = "us-central1"
}

variable "root_domain" {
  description = "日本個人事業主が所有し米国LLCへサブドメインをリースするルートドメイン"
  type        = string
  default     = "gc2223.com"
}

variable "enable_domain_mapping" {
  description = "Webmaster Central でドメイン所有権確認済みの場合 true にすると Cloud Run ドメインマッピングを作成"
  type        = bool
  default     = true
}

variable "container_image_jp" {
  description = "日本側 ASP ルーティング＆精算ワーカー用コンテナイメージ"
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "container_image_us" {
  description = "米国側 UCP 2026-08-25 コマースサーバー用コンテナイメージ"
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

provider "google" {
  user_project_override = true
  billing_project       = var.antigravity_project_id
  region = var.us_region
}

resource "random_id" "project_suffix" {
  byte_length = 2
}

# ==============================================================================
# 2. フォルダ階層構築 (Organization -> Terraform -> JP / US)
# ==============================================================================

resource "google_folder" "terraform_root" {
  display_name = "Terraform"
  parent       = "organizations/${var.org_id}"
}

resource "google_folder" "jp_sole_proprietor" {
  display_name = "JP-SoleProprietor"
  parent       = google_folder.terraform_root.name
}

resource "google_folder" "us_llc" {
  display_name = "US-GlobalCommerce22LLC"
  parent       = google_folder.terraform_root.name
}

# ==============================================================================
# 3. 日米プロジェクト生成と請求・契約ラベル分離
# ==============================================================================

resource "google_project" "jp_media_prod" {
  name                = "UCP JP Media and Settlement"
  project_id          = "${var.jp_project_id_prefix}-${random_id.project_suffix.hex}"
  folder_id           = google_folder.jp_sole_proprietor.folder_id
  billing_account     = var.billing_account_id
  auto_create_network = false

  labels = {
    owner_entity    = "jp-sole-proprietor"
    cost_allocation = "provider-internal"
    managed_by      = "terraform"
    orchestrator    = "antigravity"
  }
}

resource "google_project" "us_llc_prod" {
  name                = "UCP US LLC Commerce Hub"
  project_id          = "${var.us_project_id_prefix}-${random_id.project_suffix.hex}"
  folder_id           = google_folder.us_llc.folder_id
  billing_account     = var.billing_account_id
  auto_create_network = false

  labels = {
    owner_entity    = "us-globalcommerce22-llc"
    cost_allocation = "lease-reimbursable-export-exempt"
    contract_ref    = "master-infra-lease-2026"
    managed_by      = "terraform"
    orchestrator    = "antigravity"
  }
}

# ==============================================================================
# 4. 必須 Google Cloud API の一括有効化 (Storage / Compute / Logging 含む完全版)
# ==============================================================================

locals {
  common_services = toset([
    "compute.googleapis.com",
    "storage.googleapis.com",
    "logging.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "pubsub.googleapis.com",
    "workflows.googleapis.com",
    "artifactregistry.googleapis.com",
    "cloudbuild.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com"
  ])

  jp_services = toset(concat(tolist(local.common_services), [
    "bigquery.googleapis.com",
    "sheets.googleapis.com"
  ]))

  us_services = toset(concat(tolist(local.common_services), [
    "cloudkms.googleapis.com",
    "firestore.googleapis.com"
  ]))

  antigravity_services = toset([
    "aiplatform.googleapis.com",
    "storage.googleapis.com",
    "run.googleapis.com",
    "workflows.googleapis.com",
    "pubsub.googleapis.com",
    "secretmanager.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "iam.googleapis.com"
  ])
}

resource "google_project_service" "antigravity_apis" {
  for_each           = local.antigravity_services
  project            = var.antigravity_project_id
  service            = each.value
  disable_on_destroy = false
}

resource "google_project_service" "jp_apis" {
  for_each           = local.jp_services
  project            = google_project.jp_media_prod.project_id
  service            = each.value
  disable_on_destroy = false
}

resource "google_project_service" "us_apis" {
  for_each           = local.us_services
  project            = google_project.us_llc_prod.project_id
  service            = each.value
  disable_on_destroy = false
}

# ==============================================================================
# 5. 総指揮官 AntiGravity (antigravity-513415) の司令塔 SA と横断 IAM 配線
# ==============================================================================

resource "google_service_account" "antigravity_commander" {
  project      = var.antigravity_project_id
  account_id   = "antigravity-commander"
  display_name = "AntiGravity Master Orchestrator (JP/US Cross-Border Commander)"
  depends_on   = [google_project_service.antigravity_apis]
}

resource "google_project_iam_member" "commander_vertex_ai" {
  project = var.antigravity_project_id
  role    = "roles/aiplatform.user"
  member  = "serviceAccount:${google_service_account.antigravity_commander.email}"
}

locals {
  commander_folder_roles = toset([
    "roles/run.invoker",
    "roles/workflows.invoker",
    "roles/pubsub.publisher",
    "roles/pubsub.subscriber",
    "roles/secretmanager.secretAccessor",
    "roles/bigquery.dataEditor"
  ])
}

resource "google_folder_iam_member" "commander_controls_jp" {
  for_each = local.commander_folder_roles
  folder   = google_folder.jp_sole_proprietor.name
  role     = each.value
  member   = "serviceAccount:${google_service_account.antigravity_commander.email}"
}

resource "google_folder_iam_member" "commander_controls_us" {
  for_each = local.commander_folder_roles
  folder   = google_folder.us_llc.name
  role     = each.value
  member   = "serviceAccount:${google_service_account.antigravity_commander.email}"
}

resource "google_project_iam_member" "commander_controls_firebase" {
  project = var.firebase_project_id
  role    = "roles/run.invoker"
  member  = "serviceAccount:${google_service_account.antigravity_commander.email}"
}

# ==============================================================================
# 6. Cloud Build 専用カスタム SA とビルド権限の Terraform 自動最適化 (Error 403 根絶)
# ==============================================================================

locals {
  cloudbuild_required_roles = toset([
    "roles/cloudbuild.builds.builder",
    "roles/storage.admin",
    "roles/artifactregistry.writer",
    "roles/logging.logWriter"
  ])
}

# 🇯🇵 日本側 Cloud Build 専用サービスアカウント & 最小権限 IAM
resource "google_service_account" "jp_cloudbuild_sa" {
  project      = google_project.jp_media_prod.project_id
  account_id   = "ucp-jp-cloudbuild-sa"
  display_name = "JP Dedicated Cloud Build Service Account"
  depends_on   = [google_project_service.jp_apis]
}

resource "google_project_iam_member" "jp_cloudbuild_custom_iam" {
  for_each = local.cloudbuild_required_roles
  project  = google_project.jp_media_prod.project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.jp_cloudbuild_sa.email}"
}

resource "google_project_iam_member" "jp_compute_default_build_iam" {
  for_each   = local.cloudbuild_required_roles
  project    = google_project.jp_media_prod.project_id
  role       = each.value
  member     = "serviceAccount:${google_project.jp_media_prod.number}-compute@developer.gserviceaccount.com"
  depends_on = [google_project_service.jp_apis]
}

# 🇺🇸 米国側 Cloud Build 専用サービスアカウント & 最小権限 IAM
resource "google_service_account" "us_cloudbuild_sa" {
  project      = google_project.us_llc_prod.project_id
  account_id   = "ucp-us-cloudbuild-sa"
  display_name = "US Dedicated Cloud Build Service Account"
  depends_on   = [google_project_service.us_apis]
}

resource "google_project_iam_member" "us_cloudbuild_custom_iam" {
  for_each = local.cloudbuild_required_roles
  project  = google_project.us_llc_prod.project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.us_cloudbuild_sa.email}"
}

resource "google_project_iam_member" "us_compute_default_build_iam" {
  for_each   = local.cloudbuild_required_roles
  project    = google_project.us_llc_prod.project_id
  role       = each.value
  member     = "serviceAccount:${google_project.us_llc_prod.number}-compute@developer.gserviceaccount.com"
  depends_on = [google_project_service.us_apis]
}

# ==============================================================================
# 7. 日米 Artifact Registry リポジトリの宣言的構築 (Task 2 コンテナ保管庫)
# ==============================================================================

resource "google_artifact_registry_repository" "jp_containers" {
  project       = google_project.jp_media_prod.project_id
  location      = var.jp_region
  repository_id = "ucp-containers"
  description   = "JP Campaign Router & Settlement Worker Container Repository"
  format        = "DOCKER"
  depends_on    = [google_project_service.jp_apis]
}

resource "google_artifact_registry_repository" "us_containers" {
  project       = google_project.us_llc_prod.project_id
  location      = var.us_region
  repository_id = "ucp-containers"
  description   = "US LLC UCP 2026-08-25 Commerce Server Container Repository"
  format        = "DOCKER"
  depends_on    = [google_project_service.us_apis]
}

# ==============================================================================