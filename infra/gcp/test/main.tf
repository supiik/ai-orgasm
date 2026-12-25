# Orgasm test environment (project from foundation/test). Deployed from the test branch.
terraform {
  required_version = ">= 1.10"
  required_providers {
    google = { source = "hashicorp/google", version = "~> 7.0" }
  }
  # tofu init -backend-config=bucket=<state_bucket from foundation/test> \
  #           -backend-config=impersonate_service_account=<deployer from foundation/test>
  backend "gcs" {
    prefix = "app"
  }
}

variable "project_id" { type = string }

variable "deployer" {
  type        = string
  default     = null
  description = "Service account to impersonate for local runs; leave null when already authenticated as deployer (e.g. GitHub WIF)"
}

# foundation/test output products.orgasm.run_accounts (TF_VAR_run_accounts, not stored in git)
variable "run_accounts" { type = map(string) }

variable "authorized_domains" {
  type    = list(string)
  default = ["localhost"]
}

variable "api_image" {
  type    = string
  default = ""
}

variable "portal_urls" {
  type    = list(string)
  default = []
}

variable "mfa_state" {
  type    = string
  default = "ENABLED"
}

provider "google" {
  project                     = var.project_id
  impersonate_service_account = var.deployer != null && var.deployer != "" ? var.deployer : null
}

module "app" {
  source             = "../modules/app"
  env                = "test"
  project_id         = var.project_id
  authorized_domains = var.authorized_domains
  run_accounts       = var.run_accounts
  api_image          = var.api_image
  portal_urls        = var.portal_urls
  mfa_state          = var.mfa_state
}

output "user_tenant" { value = module.app.user_tenant }
output "keks" { value = module.app.keks }
output "artifact_registry" { value = module.app.artifact_registry }
output "api_url" { value = module.app.api_url }
