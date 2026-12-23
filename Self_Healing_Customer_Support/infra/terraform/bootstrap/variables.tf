variable "region" {
  description = "AWS region for all stacks."
  type        = string
  default     = "us-east-1"
}

variable "github_repository" {
  description = "GitHub repository allowed to assume the CI/CD roles, as owner/name."
  type        = string
  validation {
    condition     = can(regex("^[\\w.-]+/[\\w.-]+$", var.github_repository))
    error_message = "Use the form owner/name."
  }
}

variable "create_github_oidc_provider" {
  description = "Create the account's GitHub Actions OIDC provider. false = reuse one another stack created."
  type        = bool
  default     = true
}

variable "github_environment_prefix" {
  description = "Prefix of the GitHub environments allowed to assume the roles (support-staging, support-production), so this app's roles can't be assumed by other apps' jobs in the same repository."
  type        = string
  default     = "support-"
}
