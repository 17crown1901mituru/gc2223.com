terraform {
  backend "gcs" {
    bucket = "antigravity-513415-tfstate"
    prefix = "17crown2223-org/master"
  }
}