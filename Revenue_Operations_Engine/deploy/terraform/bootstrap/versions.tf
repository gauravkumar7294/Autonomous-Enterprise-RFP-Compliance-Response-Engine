# ---------------------------------------------------------------------------------------------------
# Revenue Operations Engine - one-time, account-level BOOTSTRAP stack (local state on purpose).
#
# Run ONCE per AWS account by an administrator, before any environment stack:
#   cd deploy/terraform/bootstrap
#   terraform init
#   terraform apply -var github_repository=<owner>/<repo>
#
# It creates everything the environment stacks (deploy/terraform) and GitHub Actions need up front:
#   1. S3 bucket for remote Terraform state (versioned, encrypted, public access blocked)
#   2. DynamoDB table for state locking
#   3. GitHub Actions OIDC identity provider (or reuses the one a sibling project already created)
#   4. ECR repositories revops-engine-api / revops-engine-web, SHARED by staging and production
#      (sibling convention: the same immutable image tag is promoted from staging to production)
#   5. IAM roles assumed by GitHub Actions through OIDC (no long-lived AWS keys anywhere):
#        revops-github-deploy-staging     - push images, describe EKS, helm deploy (staging)
#        revops-github-deploy-production  - same for production
#        revops-github-terraform          - terraform plan/apply of the environment stacks
#
# After apply, copy the `state_bucket` output into environments/<env>.backend.hcl.
# Keep the local terraform.tfstate of this stack somewhere safe (or migrate it into the new bucket).
# ---------------------------------------------------------------------------------------------------

terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "revops-engine", ManagedBy = "terraform", Stack = "bootstrap" }
  }
}
