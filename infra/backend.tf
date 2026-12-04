terraform {
  backend "gcs" {
    bucket = "antigravity-513415-tfstate"
    prefix = "fir-gemini-34ca8/infra"
  }
}
