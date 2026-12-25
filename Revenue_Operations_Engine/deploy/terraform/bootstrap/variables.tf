variable "region" {
  description = "AWS region of the state bucket, lock table, ECR repositories and the environment stacks."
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
  description = "Create the account's GitHub Actions OIDC provider. Set false when a sibling project (support / recon / rfp bootstrap) already created it; it is then looked up and reused."
  type        = bool
  default     = true
}

variable "github_environment_prefix" {
  description = "Prefix of the GitHub environments allowed to assume the roles (revops-staging, revops-production). Keeps other apps' jobs in the same monorepo from assuming these roles."
  type        = string
  default     = "revops-"
}

variable "terraform_role_allow_pull_requests" {
  description = "Also let pull_request workflows assume revops-github-terraform (for speculative plans). Off by default: a PR can change the workflow and the role is powerful. Prefer plans on main or in the protected environments."
  type        = bool
  default     = false
}

variable "state_bucket_name" {
  description = "Override the state bucket name. Empty = revops-tfstate-<account-id>."
  type        = string
  default     = ""
}

variable "lock_table_name" {
  description = "DynamoDB table used for Terraform state locking."
  type        = string
  default     = "revops-terraform-locks"
}

variable "ecr_keep_images" {
  description = "Number of images kept per ECR repository by the lifecycle policy."
  type        = number
  default     = 100
}
