# One-time, account-level bootstrap (local state). Run once by an administrator:
#   terraform init && terraform apply -var github_repository=<owner>/<repo>
# Creates: the remote-state bucket for the environment stacks, the ECR repositories shared by
# all environments (the same image is promoted from staging to production), and the GitHub
# Actions OIDC roles, so CI/CD never stores long-lived AWS keys.

terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = { Project = "support-copilot", ManagedBy = "terraform", Stack = "bootstrap" } }
}

data "aws_caller_identity" "current" {}

locals {
  account_id   = data.aws_caller_identity.current.account_id
  state_bucket = "support-tfstate-${local.account_id}"
  repositories = ["support-backend", "support-frontend"]
}

# ------------------------------------------------------------------ Terraform remote state
#trivy:ignore:AWS-0132
resource "aws_s3_bucket" "tfstate" {
  bucket = local.state_bucket
  lifecycle { prevent_destroy = true }
}

resource "aws_s3_bucket_versioning" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  versioning_configuration { status = "Enabled" }
}

# SSE-KMS with the AWS-managed key; a customer-managed key adds cost and key-policy upkeep here.
#trivy:ignore:AWS-0132
resource "aws_s3_bucket_server_side_encryption_configuration" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "aws:kms" }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_public_access_block" "tfstate" {
  bucket                  = aws_s3_bucket.tfstate.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# ------------------------------------------------------------------ Container registries
resource "aws_ecr_repository" "this" {
  for_each             = toset(local.repositories)
  name                 = each.value
  image_tag_mutability = "IMMUTABLE" # a git SHA always means the same image
  image_scanning_configuration { scan_on_push = true }
  encryption_configuration { encryption_type = "KMS" }
}

resource "aws_ecr_lifecycle_policy" "this" {
  for_each   = aws_ecr_repository.this
  repository = each.value.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the last 100 images"
      selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 100 }
      action       = { type = "expire" }
    }]
  })
}

# ------------------------------------------------------------------ GitHub Actions OIDC
# One GitHub OIDC provider per AWS account. If another stack (e.g. rfp-compliance-engine) already
# created it, set create_github_oidc_provider = false and this stack reuses it.
resource "aws_iam_openid_connect_provider" "github" {
  count          = var.create_github_oidc_provider ? 1 : 0
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_openid_connect_provider" "github" {
  count = var.create_github_oidc_provider ? 0 : 1
  url   = "https://token.actions.githubusercontent.com"
}

locals {
  github_oidc_provider_arn = var.create_github_oidc_provider ? aws_iam_openid_connect_provider.github[0].arn : data.aws_iam_openid_connect_provider.github[0].arn
}

# Trust only this repository, and only the named GitHub environment (which can require approvals).
data "aws_iam_policy_document" "github_trust" {
  for_each = toset(["staging", "production"])
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [local.github_oidc_provider_arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:${var.github_repository}:environment:${var.github_environment_prefix}${each.value}"]
    }
  }
}

# Builds images and deploys the Helm release. Kubernetes access is limited to the app
# namespace by the access entry + Role the environment stack creates.
resource "aws_iam_role" "deploy" {
  for_each             = toset(["staging", "production"])
  name                 = "support-github-deploy-${each.value}"
  assume_role_policy   = data.aws_iam_policy_document.github_trust[each.value].json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "deploy" {
  statement {
    sid       = "EcrAuth"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
  statement {
    sid = "EcrPushPull"
    actions = [
      "ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer",
      "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage",
      "ecr:DescribeImages", "ecr:DescribeImageScanFindings",
    ]
    resources = [for r in aws_ecr_repository.this : r.arn]
  }
  statement {
    sid       = "EksDescribe"
    actions   = ["eks:DescribeCluster"]
    resources = ["arn:aws:eks:${var.region}:${local.account_id}:cluster/support-*"]
  }
  statement {
    sid       = "ReadInfraValues"
    actions   = ["ssm:GetParameter"]
    resources = ["arn:aws:ssm:${var.region}:${local.account_id}:parameter/support/*"]
  }
  statement {
    sid       = "StaticAssets"
    actions   = ["s3:PutObject", "s3:ListBucket", "s3:GetObject"]
    resources = ["arn:aws:s3:::support-*-static-${local.account_id}", "arn:aws:s3:::support-*-static-${local.account_id}/*"]
  }
}

resource "aws_iam_role_policy" "deploy" {
  for_each = aws_iam_role.deploy
  name     = "deploy"
  role     = each.value.id
  policy   = data.aws_iam_policy_document.deploy.json
}

# Runs terraform plan/apply for an environment. Broad by necessity (it creates VPCs, EKS, IAM);
# protected by the GitHub environment's required reviewers and the OIDC subject condition.
data "aws_iam_policy_document" "terraform_trust" {
  for_each = toset(["staging", "production"])
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [local.github_oidc_provider_arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    # "plan" jobs run on main without an environment; "apply" jobs run in the protected environment.
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values = [
        "repo:${var.github_repository}:environment:${var.github_environment_prefix}${each.value}",
        "repo:${var.github_repository}:ref:refs/heads/main",
      ]
    }
  }
}

resource "aws_iam_role" "terraform" {
  for_each           = toset(["staging", "production"])
  name               = "support-github-terraform-${each.value}"
  assume_role_policy = data.aws_iam_policy_document.terraform_trust[each.value].json
}

resource "aws_iam_role_policy_attachment" "terraform_admin" {
  for_each   = aws_iam_role.terraform
  role       = each.value.name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}
