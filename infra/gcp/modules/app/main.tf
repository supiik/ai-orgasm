# Orgasm resources on Google Cloud, shared between test and production; differences only through variables.
terraform {
  required_providers {
    google = { source = "hashicorp/google", version = "~> 7.0" }
  }
}

variable "env" {
  type = string
  validation {
    condition     = contains(["test", "prod"], var.env)
    error_message = "env must be test or prod."
  }
}

variable "run_accounts" {
  type        = map(string)
  description = "service name => service account e-mail, the run_accounts output of foundation (products.tf)"
}

variable "project_id" { type = string }

variable "authorized_domains" {
  type    = list(string)
  default = []
}

variable "api_image" {
  type        = string
  default     = ""
  description = "Container image URI for the Cloud Run backend; empty skips Cloud Run creation until an image is built"
}

variable "portal_urls" {
  type        = list(string)
  default     = []
  description = "Allowed frontend origins for CORS (PORTAL_URLS)"
}

variable "mfa_state" {
  type        = string
  default     = "ENABLED"
  description = "Project-level Identity Platform MFA state: MANDATORY or ENABLED"
}

module "identity" {
  source             = "git::https://github.com/supiik/platform-infra.git//modules/product-identity?ref=v0.6.0"
  project_id         = var.project_id
  tenants            = { users = "Users" }
  authorized_domains = distinct(concat(local.default_authorized_domains, var.authorized_domains))
  mfa_state          = var.mfa_state
  identity_members   = { api = "serviceAccount:${var.run_accounts["api"]}" }
}

module "data" {
  source      = "git::https://github.com/supiik/platform-infra.git//modules/product-data?ref=v0.3.0"
  project_id  = var.project_id
  production  = var.env == "prod"
  app_members = { for service, email in var.run_accounts : service => "serviceAccount:${email}" }
  secrets = [
    "orgasm__${var.env}__spotify-client-id",
    "orgasm__${var.env}__spotify-client-secret",
  ]
  secret_readers = {
    "orgasm__${var.env}__spotify-client-id"     = ["api"]
    "orgasm__${var.env}__spotify-client-secret" = ["api"]
  }
}

resource "google_artifact_registry_repository" "api" {
  project                = var.project_id
  location               = "europe-west3"
  repository_id          = "orgasm"
  format                 = "DOCKER"
  description            = "Docker images for orgasm backend"
  cleanup_policy_dry_run = false

  # Retain the latest images for active Cloud Run revisions and rollbacks;
  # prune older builds to stay within the 0.5 GB Always Free limit (MGT-ADR-11).
  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions {
      keep_count = 3
    }
  }

  cleanup_policies {
    id     = "delete-old"
    action = "DELETE"
    condition {
      tag_state  = "ANY"
      older_than = "604800s"
    }
  }
}

locals {
  default_portal_urls = concat(
    [
      "https://${var.project_id}.web.app",
      "https://${var.project_id}.firebaseapp.com",
    ],
    var.env == "test" ? ["http://localhost:5173"] : [],
  )
  default_authorized_domains = concat(
    [
      "${var.project_id}.web.app",
      "${var.project_id}.firebaseapp.com",
    ],
    var.env == "test" ? ["localhost"] : [],
  )
}

module "api" {
  count               = var.api_image != "" ? 1 : 0
  source              = "git::https://github.com/supiik/platform-infra.git//modules/web-service?ref=v0.3.0"
  project_id          = var.project_id
  name                = "orgasm-api"
  service_account     = var.run_accounts["api"]
  image               = var.api_image
  deletion_protection = var.env == "prod"
  max_instances       = var.env == "prod" ? 4 : 1
  public              = true
  env_vars = {
    GCP_PROJECT          = var.project_id
    GCP_REGION           = "europe-west3"
    FIRESTORE_COLLECTION = "orgasm"
    KEK                  = module.data.keks["api"]
    USER_TENANT          = module.identity.tenants["users"]
    SPOTIFY_PREFIX       = "/orgasm/${var.env}"
    PORTAL_URLS          = join(",", distinct(concat(local.default_portal_urls, var.portal_urls)))
  }
}

output "user_tenant" { value = module.identity.tenants["users"] }
output "keks" { value = module.data.keks }
output "artifact_registry" { value = "${google_artifact_registry_repository.api.location}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.api.repository_id}" }
output "api_url" { value = length(module.api) > 0 ? module.api[0].url : "" }
