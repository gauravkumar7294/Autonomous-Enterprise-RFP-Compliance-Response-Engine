data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

locals {
  account_id   = data.aws_caller_identity.current.account_id
  partition    = data.aws_partition.current.partition
  state_bucket = var.state_bucket_name != "" ? var.state_bucket_name : "revops-tfstate-${local.account_id}"
  environments = toset(["staging", "production"])

  # Shared by both environments (sibling convention). Names are part of the CI/Helm contract.
  repositories = toset(["revops-engine-api", "revops-engine-web"])
}

# ===================================================================================================
# 1. Terraform remote state bucket
# ===================================================================================================
#trivy:ignore:AWS-0089 (access logging for the state bucket is optional; CloudTrail data events cover audit)
resource "aws_s3_bucket" "tfstate" {
  bucket = local.state_bucket
  lifecycle { prevent_destroy = true }
}

resource "aws_s3_bucket_versioning" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  versioning_configuration { status = "Enabled" } # every state revision is recoverable
}

#trivy:ignore:AWS-0132 (SSE-KMS with the AWS-managed key; a CMK adds key-policy upkeep for little gain here)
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

resource "aws_s3_bucket_ownership_controls" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  rule { object_ownership = "BucketOwnerEnforced" }
}

# Refuse plain-HTTP access to state (state files contain generated secrets).
data "aws_iam_policy_document" "tfstate_tls_only" {
  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]
    resources = [
      aws_s3_bucket.tfstate.arn,
      "${aws_s3_bucket.tfstate.arn}/*",
    ]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  policy = data.aws_iam_policy_document.tfstate_tls_only.json
}

# Old state revisions are kept 90 days, then expire.
resource "aws_s3_bucket_lifecycle_configuration" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  rule {
    id     = "expire-old-state-versions"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration { noncurrent_days = 90 }
  }
}

# ===================================================================================================
# 2. State lock table (DynamoDB). Referenced as dynamodb_table in environments/<env>.backend.hcl.
# ===================================================================================================
#trivy:ignore:AWS-0024 (PITR not needed: the table only holds short-lived lock items)
resource "aws_dynamodb_table" "locks" {
  name         = var.lock_table_name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "LockID"

  attribute {
    name = "LockID"
    type = "S"
  }

  server_side_encryption { enabled = true }
  lifecycle { prevent_destroy = true }
}

# ===================================================================================================
# 3. ECR repositories (shared by staging and production)
# ===================================================================================================
resource "aws_ecr_repository" "this" {
  for_each             = local.repositories
  name                 = each.value
  image_tag_mutability = "IMMUTABLE" # a git SHA tag always means the same image
  image_scanning_configuration { scan_on_push = true }
  encryption_configuration { encryption_type = "KMS" }
}

resource "aws_ecr_lifecycle_policy" "this" {
  for_each   = aws_ecr_repository.this
  repository = each.value.name
  policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Drop untagged layers/images after 7 days"
        selection    = { tagStatus = "untagged", countType = "sinceImagePushed", countUnit = "days", countNumber = 7 }
        action       = { type = "expire" }
      },
      {
        rulePriority = 2
        description  = "Keep the last ${var.ecr_keep_images} images"
        selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = var.ecr_keep_images }
        action       = { type = "expire" }
      },
    ]
  })
}

# ===================================================================================================
# 4. GitHub Actions OIDC provider (one per AWS account)
# ===================================================================================================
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

# ===================================================================================================
# 5a. Deploy roles: revops-github-deploy-<env>
#     Trusted ONLY for jobs of this repository running in GitHub environment revops-<env>
#     (configure required reviewers on revops-production in GitHub).
# ===================================================================================================
data "aws_iam_policy_document" "deploy_trust" {
  for_each = local.environments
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

resource "aws_iam_role" "deploy" {
  for_each             = local.environments
  name                 = "revops-github-deploy-${each.value}"
  description          = "GitHub Actions: build/push images and helm-deploy revops-${each.value}"
  assume_role_policy   = data.aws_iam_policy_document.deploy_trust[each.value].json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "deploy" {
  for_each = local.environments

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
      "ecr:DescribeImages", "ecr:DescribeRepositories", "ecr:DescribeImageScanFindings", "ecr:ListImages",
    ]
    resources = [for r in aws_ecr_repository.this : r.arn]
  }
  # kubectl/helm authenticate with `aws eks get-token`; what the role may do INSIDE the cluster is
  # decided by the EKS access entry + namespaced RBAC the environment stack creates (namespace only).
  statement {
    sid       = "EksDescribe"
    actions   = ["eks:DescribeCluster"]
    resources = ["arn:${local.partition}:eks:${var.region}:${local.account_id}:cluster/revops-${each.value}"]
  }
  statement {
    sid       = "EksList"
    actions   = ["eks:ListClusters"]
    resources = ["*"]
  }
  # Infra facts published by the environment stack (cluster name, cert ARNs, SG ids, ...).
  statement {
    sid       = "ReadInfraParameters"
    actions   = ["ssm:GetParameter", "ssm:GetParameters"]
    resources = ["arn:${local.partition}:ssm:${var.region}:${local.account_id}:parameter/revops/${each.value}/*"]
  }
  # The X-Origin-Verify value the Ingress (ALB rule condition) must match. Nothing else is readable.
  statement {
    sid       = "ReadOriginHeaderSecret"
    actions   = ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]
    resources = ["arn:${local.partition}:secretsmanager:${var.region}:${local.account_id}:secret:revops/${each.value}/alb-origin-verify-*"]
  }
  # Purge the CDN after a release (HTML referencing new hashed assets).
  statement {
    sid       = "CloudFrontInvalidate"
    actions   = ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation", "cloudfront:ListDistributions"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "deploy" {
  for_each = aws_iam_role.deploy
  name     = "deploy"
  role     = each.value.id
  policy   = data.aws_iam_policy_document.deploy[each.key].json
}

# ===================================================================================================
# 5b. Terraform role: revops-github-terraform (plan/apply of both environment stacks)
#     Broad by necessity (it creates VPCs, EKS, IAM, Aurora, CloudFront). Protected by:
#       - the OIDC subject condition (this repo; main branch or the protected GitHub environments)
#       - required reviewers on the revops-production GitHub environment
# ===================================================================================================
data "aws_iam_policy_document" "terraform_trust" {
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
      values = concat(
        [for env in local.environments : "repo:${var.github_repository}:environment:${var.github_environment_prefix}${env}"],
        ["repo:${var.github_repository}:ref:refs/heads/main"],
        var.terraform_role_allow_pull_requests ? ["repo:${var.github_repository}:pull_request"] : [],
      )
    }
  }
}

resource "aws_iam_role" "terraform" {
  name                 = "revops-github-terraform"
  description          = "GitHub Actions: terraform plan/apply for revops-staging and revops-production"
  assume_role_policy   = data.aws_iam_policy_document.terraform_trust.json
  max_session_duration = 7200 # EKS + Aurora creation can take > 1h on first apply
}

resource "aws_iam_role_policy_attachment" "terraform_admin" {
  role       = aws_iam_role.terraform.name
  policy_arn = "arn:${local.partition}:iam::aws:policy/AdministratorAccess"
}
